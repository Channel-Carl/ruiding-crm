import type {
  PricingAnalysisItem,
  PricingAnalysisQuery,
  PricingAnalysisResult,
  PricingAnalysisSummary,
  PricingAnalysisTrendPoint,
  PricingFactorBarItem,
  PricingScatterPoint,
} from '@ruiding/shared';
import { ORGANIZATION_TYPE_LABELS, provinceToRegion } from '@ruiding/shared';

export class PricingAnalysisRepository {
  constructor(private readonly db: D1Database) {}

  private buildCommonWhere(filters: PricingAnalysisQuery): {
    whereClauses: string[];
    binds: unknown[];
  } {
    const whereClauses: string[] = [
      "c.status IN ('signed', 'performing', 'completed')",
      'ci.unit_price_cents > 0',
    ];
    const binds: unknown[] = [];
    if (filters.archiveScope !== 'all') whereClauses.push('c.archived_at IS NULL');
    if (filters.contractStatus && filters.contractStatus !== 'all') {
      whereClauses.push('c.status = ?');
      binds.push(filters.contractStatus);
    }

    if (filters.productId) {
      whereClauses.push('ci.product_id = ?');
      binds.push(filters.productId);
    }
    if (filters.brand) {
      whereClauses.push('(ci.brand_snapshot = ? OR p.brand = ?)');
      binds.push(filters.brand, filters.brand);
    }
    if (filters.category) {
      whereClauses.push('p.category = ?');
      binds.push(filters.category);
    }
    if (filters.q) {
      const keyword = `%${filters.q.trim()}%`;
      whereClauses.push(
        '(p.name LIKE ? OR p.model LIKE ? OR ci.brand_snapshot LIKE ? OR ci.model_snapshot LIKE ? OR c.contract_no LIKE ? OR c.title LIKE ? OR tp.name_snapshot LIKE ?)',
      );
      binds.push(keyword, keyword, keyword, keyword, keyword, keyword, keyword);
    }
    if (filters.startDate) {
      whereClauses.push('c.sign_date >= ?');
      binds.push(filters.startDate);
    }
    if (filters.endDate) {
      whereClauses.push('c.sign_date <= ?');
      binds.push(filters.endDate);
    }
    if (filters.customerTypes && filters.customerTypes.length > 0) {
      const placeholders = filters.customerTypes.map(() => '?').join(', ');
      whereClauses.push(`tp.org_type IN (${placeholders})`);
      binds.push(...filters.customerTypes);
    }
    if (filters.province) {
      whereClauses.push('tp.province = ?');
      binds.push(filters.province);
    }
    if (filters.city) {
      whereClauses.push('tp.city = ?');
      binds.push(filters.city);
    }

    return { whereClauses, binds };
  }

  private targetPartyCteSql(): string {
    return `WITH eligible_party AS (
      SELECT
        cp.contract_id,
        cp.name_snapshot,
        cp.role,
        org_type,
        province,
        city
      FROM contract_party cp
      JOIN (
        SELECT id, type AS org_type, province, city
        FROM organization_unit
      ) ou ON ou.id = cp.organization_unit_id
      WHERE cp.role = ? OR (? = 'end_user' AND cp.role = 'buyer')
    ), party_role_group AS (
      SELECT
        contract_id,
        role,
        GROUP_CONCAT(name_snapshot, ' / ') AS name_snapshot,
        CASE
          WHEN COUNT(DISTINCT COALESCE(org_type, '')) = 1 THEN MAX(org_type)
          ELSE NULL
        END AS org_type,
        CASE
          WHEN COUNT(DISTINCT COALESCE(province, '')) = 1 THEN MAX(province)
          ELSE NULL
        END AS province,
        CASE
          WHEN COUNT(DISTINCT COALESCE(city, '')) = 1 THEN MAX(city)
          ELSE NULL
        END AS city,
        COUNT(*) AS party_count
      FROM eligible_party
      GROUP BY contract_id, role
    ), target_party AS (
      SELECT
        contract_id,
        name_snapshot,
        role,
        org_type,
        province,
        city,
        party_count
      FROM (
        SELECT
          party_role_group.*,
          ROW_NUMBER() OVER (
            PARTITION BY contract_id
            ORDER BY CASE
              WHEN role = 'end_user' THEN 1
              ELSE 2
            END
          ) AS rn
        FROM party_role_group
      ) WHERE rn = 1
    )`;
  }

  async analyze(filters: PricingAnalysisQuery): Promise<PricingAnalysisResult> {
    const customerRole = filters.customerRole ?? 'end_user';
    const { whereClauses, binds } = this.buildCommonWhere(filters);

    const sql = `
      ${this.targetPartyCteSql()}
      SELECT
        ci.id,
        c.id AS contract_id,
        c.contract_no,
        c.title AS contract_title,
        c.sign_date,
        ci.product_id,
        ci.brand_snapshot AS brand,
        ci.model_snapshot AS model,
        ci.description,
        ci.unit_price_cents,
        ci.quantity,
        (ci.unit_price_cents * ci.quantity) AS amount_cents,
        tp.name_snapshot AS customer_name,
        tp.role AS customer_role,
        tp.org_type AS customer_type,
        tp.party_count AS customer_party_count,
        tp.province,
        tp.city,
        a.display_name AS owner_account_name
      FROM contract_item ci
      JOIN contract c ON c.id = ci.contract_id
      JOIN target_party tp ON tp.contract_id = c.id
      JOIN account a ON a.id = c.owner_account_id
      LEFT JOIN product p ON p.id = ci.product_id
      WHERE ${whereClauses.join(' AND ')}
      ORDER BY c.sign_date DESC, c.id DESC, ci.seq_no ASC
    `;

    const { results } = await this.db
      .prepare(sql)
      .bind(customerRole, customerRole, ...binds)
      .all<{
        id: number;
        contract_id: number;
        contract_no: string;
        contract_title: string;
        sign_date: string | null;
        product_id: number | null;
        brand: string;
        model: string;
        description: string | null;
        unit_price_cents: number;
        quantity: number;
        amount_cents: number;
        customer_name: string;
        customer_role: 'end_user' | 'buyer';
        customer_type: string | null;
        customer_party_count: number;
        province: string | null;
        city: string | null;
        owner_account_name: string;
      }>();

    const allRows = results ?? [];

    if (allRows.length === 0) {
      return {
        summary: {
          totalUnits: 0,
          totalAmountCents: 0,
          weightedAvgPriceCents: 0,
          medianPriceCents: 0,
          maxPriceCents: 0,
          minPriceCents: 0,
          latestPriceCents: 0,
          latestSignDate: null,
          suggestedMinPriceCents: 0,
          suggestedMaxPriceCents: 0,
          contractCount: 0,
          minPriceContractId: null,
          maxPriceContractId: null,
          latestContractId: null,
        },
        trend: [],
        scatterPoints: [],
        factors: {
          byCustomerType: [],
          byRegion: [],
          byQuantityTier: [],
        },
        items: [],
        total: 0,
        page: 1,
        pageSize: filters.pageSize ?? 20,
      };
    }

    // 1. Compute Base Summary & Percentiles
    let totalUnits = 0;
    let totalAmountCents = 0;
    let maxPriceCents = 0;
    let minPriceCents = Infinity;
    const contractIds = new Set<number>();
    let latestPriceCents = 0;
    let latestSignDate: string | null = null;
    let latestContractId: number | null = null;
    let maxPriceContractId: number | null = null;
    let minPriceContractId: number | null = null;

    // Extract sorted prices for median & suggestions
    const sortedPrices = allRows.map((r) => r.unit_price_cents).sort((a, b) => a - b);
    const n = sortedPrices.length;

    for (let i = 0; i < allRows.length; i++) {
      const r = allRows[i]!;
      totalUnits += r.quantity;
      totalAmountCents += r.amount_cents;
      contractIds.add(r.contract_id);
      if (r.unit_price_cents > maxPriceCents) {
        maxPriceCents = r.unit_price_cents;
        maxPriceContractId = r.contract_id;
      }
      if (r.unit_price_cents < minPriceCents) {
        minPriceCents = r.unit_price_cents;
        minPriceContractId = r.contract_id;
      }

      if (!latestSignDate && r.sign_date) {
        latestPriceCents = r.unit_price_cents;
        latestSignDate = r.sign_date;
        latestContractId = r.contract_id;
      }
    }

    if (minPriceCents === Infinity) minPriceCents = 0;
    if (!latestContractId && allRows[0]) {
      latestPriceCents = allRows[0].unit_price_cents;
      latestContractId = allRows[0].contract_id;
    }
    const weightedAvgPriceCents = totalUnits > 0 ? Math.round(totalAmountCents / totalUnits) : 0;

    // Median price calculation
    let medianPriceCents = 0;
    if (n > 0) {
      if (n % 2 === 1) {
        medianPriceCents = sortedPrices[Math.floor(n / 2)]!;
      } else {
        medianPriceCents = Math.round((sortedPrices[n / 2 - 1]! + sortedPrices[n / 2]!) / 2);
      }
    }

    // Suggested quote range calculation:
    // Core benchmark around median to 75th percentile, aligned with realistic bidding headroom
    let suggestedMinPriceCents = medianPriceCents;
    let suggestedMaxPriceCents = medianPriceCents;
    if (n >= 4) {
      const p55 = sortedPrices[Math.floor(n * 0.55)]!;
      const p75 = sortedPrices[Math.floor(n * 0.75)]!;
      suggestedMinPriceCents = Math.max(medianPriceCents, p55);
      suggestedMaxPriceCents = Math.max(suggestedMinPriceCents, p75);
    } else {
      suggestedMinPriceCents = Math.min(medianPriceCents, maxPriceCents);
      suggestedMaxPriceCents = maxPriceCents;
    }
    if (suggestedMinPriceCents === suggestedMaxPriceCents && maxPriceCents > minPriceCents) {
      suggestedMinPriceCents = Math.round(medianPriceCents * 0.98);
      suggestedMaxPriceCents = Math.round(medianPriceCents * 1.05);
    }

    const summary: PricingAnalysisSummary = {
      totalUnits,
      totalAmountCents,
      weightedAvgPriceCents,
      medianPriceCents,
      maxPriceCents,
      minPriceCents,
      latestPriceCents,
      latestSignDate,
      suggestedMinPriceCents,
      suggestedMaxPriceCents,
      contractCount: contractIds.size,
      minPriceContractId,
      maxPriceContractId,
      latestContractId,
    };

    // 2. Scatter Points & Monthly Trend
    const scatterPoints: PricingScatterPoint[] = [];
    const monthGroups = new Map<
      string,
      { units: number; amount: number; contracts: Set<number>; prices: number[] }
    >();

    for (const r of allRows) {
      if (!r.sign_date) continue;
      const period = r.sign_date.substring(0, 7);

      scatterPoints.push({
        contractId: r.contract_id,
        contractNo: r.contract_no,
        signDate: r.sign_date,
        period,
        unitPriceCents: r.unit_price_cents,
        quantity: r.quantity,
        customerName: r.customer_name,
      });

      let mg = monthGroups.get(period);
      if (!mg) {
        mg = { units: 0, amount: 0, contracts: new Set(), prices: [] };
        monthGroups.set(period, mg);
      }
      mg.units += r.quantity;
      mg.amount += r.amount_cents;
      mg.contracts.add(r.contract_id);
      mg.prices.push(r.unit_price_cents);
    }

    const trend: PricingAnalysisTrendPoint[] = Array.from(monthGroups.entries())
      .map(([period, data]) => {
        data.prices.sort((a, b) => a - b);
        const mN = data.prices.length;
        const monthMedian =
          mN % 2 === 1
            ? data.prices[Math.floor(mN / 2)]!
            : Math.round((data.prices[mN / 2 - 1]! + data.prices[mN / 2]!) / 2);

        return {
          period,
          medianPriceCents: monthMedian,
          weightedAvgPriceCents: data.units > 0 ? Math.round(data.amount / data.units) : 0,
          totalUnits: data.units,
          contractCount: data.contracts.size,
        };
      })
      .sort((a, b) => a.period.localeCompare(b.period));

    // 3. Influencing Factors Overview (By Customer Type, Region, Quantity Tier)
    const typeMap = new Map<string, { units: number; amount: number; count: number }>();
    const regionMap = new Map<string, { units: number; amount: number; count: number }>();
    const tierMap = new Map<string, { units: number; amount: number; count: number }>([
      ['1', { units: 0, amount: 0, count: 0 }],
      ['2-5', { units: 0, amount: 0, count: 0 }],
      ['6-10', { units: 0, amount: 0, count: 0 }],
      ['10+', { units: 0, amount: 0, count: 0 }],
    ]);

    for (const r of allRows) {
      // By Customer Type
      const cType = r.customer_type || (r.customer_party_count > 1 ? 'multiple' : 'other');
      const cGroup = typeMap.get(cType) || { units: 0, amount: 0, count: 0 };
      cGroup.units += r.quantity;
      cGroup.amount += r.amount_cents;
      cGroup.count += 1;
      typeMap.set(cType, cGroup);

      // By Region
      const region = r.province
        ? provinceToRegion(r.province)
        : r.customer_party_count > 1
          ? '多方/跨区域'
          : '其他';
      const rGroup = regionMap.get(region) || { units: 0, amount: 0, count: 0 };
      rGroup.units += r.quantity;
      rGroup.amount += r.amount_cents;
      rGroup.count += 1;
      regionMap.set(region, rGroup);

      // By Quantity Tier
      let tierKey = '1';
      if (r.quantity >= 2 && r.quantity <= 5) tierKey = '2-5';
      else if (r.quantity >= 6 && r.quantity <= 10) tierKey = '6-10';
      else if (r.quantity > 10) tierKey = '10+';

      const tGroup = tierMap.get(tierKey)!;
      tGroup.units += r.quantity;
      tGroup.amount += r.amount_cents;
      tGroup.count += 1;
    }

    const byCustomerType: PricingFactorBarItem[] = Array.from(typeMap.entries())
      .map(([key, d]) => ({
        key,
        label: key === 'multiple' ? '多方/跨类型' : ORGANIZATION_TYPE_LABELS[key] || key,
        avgPriceCents: d.units > 0 ? Math.round(d.amount / d.units) : 0,
        count: d.count,
      }))
      .sort((a, b) => b.count - a.count);

    const REGION_ORDER = [
      '华北',
      '华东',
      '华南',
      '华中',
      '西南',
      '西北',
      '东北',
      '多方/跨区域',
      '其他',
    ];
    const byRegion: PricingFactorBarItem[] = Array.from(regionMap.entries())
      .map(([region, d]) => ({
        key: region,
        label: region,
        avgPriceCents: d.units > 0 ? Math.round(d.amount / d.units) : 0,
        count: d.count,
      }))
      .sort((a, b) => {
        const idxA = REGION_ORDER.indexOf(a.key);
        const idxB = REGION_ORDER.indexOf(b.key);
        return (idxA >= 0 ? idxA : 99) - (idxB >= 0 ? idxB : 99);
      });

    const TIER_LABELS: Record<string, string> = {
      '1': '1 台',
      '2-5': '2 - 5 台',
      '6-10': '6 - 10 台',
      '10+': '10 台以上',
    };
    const byQuantityTier: PricingFactorBarItem[] = ['1', '2-5', '6-10', '10+']
      .map((key) => {
        const d = tierMap.get(key)!;
        return {
          key,
          label: TIER_LABELS[key]!,
          avgPriceCents: d.units > 0 ? Math.round(d.amount / d.units) : 0,
          count: d.count,
        };
      })
      .filter((item) => item.count > 0);

    // 4. Transform Table Items with relativeMedianPercent
    const allTableItems: PricingAnalysisItem[] = allRows.map((r) => {
      let relativeMedianPercent: number | null = null;
      if (medianPriceCents > 0) {
        relativeMedianPercent = Number(
          (((r.unit_price_cents - medianPriceCents) / medianPriceCents) * 100).toFixed(1),
        );
      }
      return {
        id: r.id,
        contractId: r.contract_id,
        contractNo: r.contract_no,
        contractTitle: r.contract_title,
        signDate: r.sign_date,
        productId: r.product_id,
        brand: r.brand,
        model: r.model,
        description: r.description,
        unitPriceCents: r.unit_price_cents,
        quantity: r.quantity,
        amountCents: r.amount_cents,
        relativeMedianPercent,
        customerName: r.customer_name,
        customerRole: r.customer_role,
        customerType: r.customer_type,
        customerPartyCount: r.customer_party_count,
        province: r.province,
        city: r.city,
        ownerAccountName: r.owner_account_name,
      };
    });

    const requestedPage = filters.page ?? 1;
    const pageSize = filters.pageSize ?? 20;
    const page = Math.min(requestedPage, Math.max(1, Math.ceil(allTableItems.length / pageSize)));
    const offset = (page - 1) * pageSize;
    const paginatedItems = allTableItems.slice(offset, offset + pageSize);

    return {
      summary,
      trend,
      scatterPoints,
      factors: {
        byCustomerType,
        byRegion,
        byQuantityTier,
      },
      items: paginatedItems,
      total: allTableItems.length,
      page,
      pageSize,
    };
  }
}
