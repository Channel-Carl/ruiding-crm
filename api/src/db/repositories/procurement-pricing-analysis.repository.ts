import { calculateLandedCosts } from '@ruiding/shared';
import type {
  ProcurementCostAnalysisQuery,
  ProcurementCostAnalysisResult,
  ProcurementCostFactorItem,
  ProcurementCostItem,
  ProcurementCostScatterPoint,
  ProcurementCostSummary,
  ProcurementCostTrendPoint,
} from '@ruiding/shared';

interface RawProcurementRow {
  item_id: number;
  order_id: number;
  order_no: string;
  order_date: string | null;
  order_status: string;
  order_currency: string;
  order_fx_rate: number;
  other_cost_cents: number;
  supplier_id: number;
  supplier_name: string;
  product_id: number;
  product_brand: string;
  product_model: string;
  product_name: string;
  product_category: string;
  ordered_quantity: number;
  cancelled_quantity: number;
  unit_price_cents: number;
  item_currency: string;
  item_fx_rate: number;
}

export class ProcurementPricingAnalysisRepository {
  constructor(private readonly db: D1Database) {}

  async analyze(filters: ProcurementCostAnalysisQuery): Promise<ProcurementCostAnalysisResult> {
    const poWhereClauses: string[] = [
      "po.status IN ('ordered', 'closed')",
      'po.archived_at IS NULL',
    ];
    const poBinds: unknown[] = [];

    if (filters.supplierId) {
      poWhereClauses.push('po.supplier_id = ?');
      poBinds.push(filters.supplierId);
    }
    if (filters.startDate) {
      poWhereClauses.push('po.order_date >= ?');
      poBinds.push(filters.startDate);
    }
    if (filters.endDate) {
      poWhereClauses.push('po.order_date <= ?');
      poBinds.push(filters.endDate);
    }
    if (filters.productId) {
      poWhereClauses.push(
        'po.id IN (SELECT purchase_order_id FROM purchase_order_item WHERE product_id = ?)',
      );
      poBinds.push(filters.productId);
    }
    if (filters.brand) {
      poWhereClauses.push(
        'po.id IN (SELECT poi_sub.purchase_order_id FROM purchase_order_item poi_sub JOIN product p_sub ON p_sub.id = poi_sub.product_id WHERE p_sub.brand = ?)',
      );
      poBinds.push(filters.brand);
    }
    if (filters.category) {
      poWhereClauses.push(
        'po.id IN (SELECT poi_sub.purchase_order_id FROM purchase_order_item poi_sub JOIN product p_sub ON p_sub.id = poi_sub.product_id WHERE p_sub.category = ?)',
      );
      poBinds.push(filters.category);
    }
    if (filters.q) {
      const kw = `%${filters.q.trim()}%`;
      poWhereClauses.push(
        `po.id IN (
          SELECT po_sub.id
          FROM purchase_order po_sub
          JOIN supplier s_sub ON s_sub.id = po_sub.supplier_id
          LEFT JOIN purchase_order_item poi_sub ON poi_sub.purchase_order_id = po_sub.id
          LEFT JOIN product p_sub ON p_sub.id = poi_sub.product_id
          WHERE po_sub.order_no LIKE ?
             OR s_sub.name LIKE ?
             OR p_sub.name LIKE ?
             OR p_sub.model LIKE ?
             OR p_sub.brand LIKE ?
        )`,
      );
      poBinds.push(kw, kw, kw, kw, kw);
    }

    const sql = `
      SELECT
        poi.id AS item_id,
        po.id AS order_id,
        po.order_no,
        po.order_date,
        po.status AS order_status,
        po.currency AS order_currency,
        po.fx_rate AS order_fx_rate,
        COALESCE(po.other_cost_cents, 0) AS other_cost_cents,
        s.id AS supplier_id,
        s.name AS supplier_name,
        p.id AS product_id,
        p.brand AS product_brand,
        p.model AS product_model,
        p.name AS product_name,
        p.category AS product_category,
        poi.ordered_quantity,
        COALESCE(poi.cancelled_quantity, 0) AS cancelled_quantity,
        poi.unit_price_cents,
        poi.currency AS item_currency,
        poi.fx_rate AS item_fx_rate
      FROM purchase_order po
      JOIN supplier s ON s.id = po.supplier_id
      JOIN purchase_order_item poi ON poi.purchase_order_id = po.id
      JOIN product p ON p.id = poi.product_id
      WHERE ${poWhereClauses.join(' AND ')}
        AND poi.unit_price_cents > 0
      ORDER BY po.order_date DESC, po.id DESC, poi.id ASC
    `;

    const { results } = await this.db.prepare(sql).bind(...poBinds).all<RawProcurementRow>();
    const rawRows = results ?? [];

    if (rawRows.length === 0) {
      return this.emptyResult(filters.pageSize ?? 20);
    }

    // 1. Group rows by order_id to calculate landed cost per purchase order
    const orderMap = new Map<number, RawProcurementRow[]>();
    for (const row of rawRows) {
      const list = orderMap.get(row.order_id) ?? [];
      list.push(row);
      orderMap.set(row.order_id, list);
    }

    // 2. Compute landed costs for each order
    const calculatedItems: ProcurementCostItem[] = [];

    for (const [, items] of orderMap.entries()) {
      const first = items[0]!;
      const totalOtherCost = first.other_cost_cents;

      const landedInputs = items.map((it) => {
        const effectiveQty = Math.max(1, it.ordered_quantity - it.cancelled_quantity);
        const fx = it.item_fx_rate || it.order_fx_rate || 100_000_000;
        const rmbUnitPriceCents =
          it.item_currency === 'CNY'
            ? it.unit_price_cents
            : Math.round((it.unit_price_cents * fx) / 100_000_000);
        return {
          id: it.item_id,
          quantity: effectiveQty,
          rmbUnitPriceCents,
        };
      });

      const landedOutputs = calculateLandedCosts(landedInputs, totalOtherCost);
      const landedMap = new Map(
        landedOutputs.map((lo) => [lo.id, lo]),
      );

      for (const it of items) {
        const netQty = Math.max(1, it.ordered_quantity - it.cancelled_quantity);
        const lo = landedMap.get(it.item_id);
        const bareUnitPriceCents = lo?.rmbUnitPriceCents ?? it.unit_price_cents;
        const landedUnitPriceCents = lo?.landedUnitPriceCents ?? bareUnitPriceCents;
        const unitOtherCostCents = Math.max(0, landedUnitPriceCents - bareUnitPriceCents);
        const otherCostRatio =
          bareUnitPriceCents > 0
            ? Math.round((unitOtherCostCents / bareUnitPriceCents) * 1000) / 10
            : 0;
        const amountCents = bareUnitPriceCents * netQty;
        const landedAmountCents = lo?.totalLandedCostCents ?? landedUnitPriceCents * netQty;

        calculatedItems.push({
          id: it.item_id,
          orderId: it.order_id,
          orderNo: it.order_no,
          orderDate: it.order_date,
          productId: it.product_id,
          brand: it.product_brand,
          model: it.product_model,
          productName: it.product_name,
          supplierId: it.supplier_id,
          supplierName: it.supplier_name,
          quantity: netQty,
          currency: it.item_currency || it.order_currency,
          fxRate: it.item_fx_rate || it.order_fx_rate,
          originalUnitPriceCents: it.unit_price_cents,
          bareUnitPriceCents,
          landedUnitPriceCents,
          unitOtherCostCents,
          otherCostRatio,
          amountCents,
          landedAmountCents,
          status: it.order_status,
        });
      }
    }

    // 3. Filter calculated items by item-level criteria (if specified)
    let filteredItems = calculatedItems;
    if (filters.productId) {
      filteredItems = filteredItems.filter((it) => it.productId === filters.productId);
    }
    if (filters.brand) {
      filteredItems = filteredItems.filter((it) => it.brand === filters.brand);
    }
    if (filters.category) {
      const targetCategory = filters.category;
      const matchedIds = new Set(
        rawRows
          .filter((r) => r.product_category === targetCategory)
          .map((r) => r.item_id),
      );
      filteredItems = filteredItems.filter((it) => matchedIds.has(it.id));
    }
    if (filters.q) {
      const qLower = filters.q.trim().toLowerCase();
      filteredItems = filteredItems.filter(
        (it) =>
          it.orderNo.toLowerCase().includes(qLower) ||
          it.supplierName.toLowerCase().includes(qLower) ||
          it.productName.toLowerCase().includes(qLower) ||
          it.model.toLowerCase().includes(qLower) ||
          it.brand.toLowerCase().includes(qLower),
      );
    }

    if (filteredItems.length === 0) {
      return this.emptyResult(filters.pageSize ?? 20);
    }

    // Sort items by orderDate DESC, orderId DESC, id ASC
    filteredItems.sort((a, b) => {
      const dateA = a.orderDate || '';
      const dateB = b.orderDate || '';
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      if (a.orderId !== b.orderId) return b.orderId - a.orderId;
      return a.id - b.id;
    });

    // 4. Compute Summary
    let totalUnits = 0;
    let totalBareAmountCents = 0;
    let totalLandedAmountCents = 0;
    let minBarePriceCents = Infinity;
    let maxBarePriceCents = 0;
    let minLandedPriceCents = Infinity;
    let maxLandedPriceCents = 0;
    let minBarePriceOrderId: number | null = null;
    let maxBarePriceOrderId: number | null = null;
    let minLandedPriceOrderId: number | null = null;
    let maxLandedPriceOrderId: number | null = null;
    const uniqueOrders = new Set<number>();

    const sortedBarePrices = filteredItems.map((it) => it.bareUnitPriceCents).sort((a, b) => a - b);
    const sortedLandedPrices = filteredItems.map((it) => it.landedUnitPriceCents).sort((a, b) => a - b);

    for (const it of filteredItems) {
      totalUnits += it.quantity;
      totalBareAmountCents += it.amountCents;
      totalLandedAmountCents += it.landedAmountCents;
      uniqueOrders.add(it.orderId);

      if (it.bareUnitPriceCents < minBarePriceCents) {
        minBarePriceCents = it.bareUnitPriceCents;
        minBarePriceOrderId = it.orderId;
      }
      if (it.bareUnitPriceCents > maxBarePriceCents) {
        maxBarePriceCents = it.bareUnitPriceCents;
        maxBarePriceOrderId = it.orderId;
      }
      if (it.landedUnitPriceCents < minLandedPriceCents) {
        minLandedPriceCents = it.landedUnitPriceCents;
        minLandedPriceOrderId = it.orderId;
      }
      if (it.landedUnitPriceCents > maxLandedPriceCents) {
        maxLandedPriceCents = it.landedUnitPriceCents;
        maxLandedPriceOrderId = it.orderId;
      }
    }

    const n = sortedBarePrices.length;
    const medianBarePriceCents =
      n % 2 === 0
        ? Math.round(((sortedBarePrices[n / 2 - 1] ?? 0) + (sortedBarePrices[n / 2] ?? 0)) / 2)
        : (sortedBarePrices[Math.floor(n / 2)] ?? 0);
    const medianLandedPriceCents =
      n % 2 === 0
        ? Math.round(((sortedLandedPrices[n / 2 - 1] ?? 0) + (sortedLandedPrices[n / 2] ?? 0)) / 2)
        : (sortedLandedPrices[Math.floor(n / 2)] ?? 0);

    const latestItem = filteredItems[0];

    const summary: ProcurementCostSummary = {
      totalUnits,
      totalBareAmountCents,
      totalLandedAmountCents,
      totalOtherCostCents: Math.max(0, totalLandedAmountCents - totalBareAmountCents),
      weightedAvgBarePriceCents: totalUnits > 0 ? Math.round(totalBareAmountCents / totalUnits) : 0,
      weightedAvgLandedPriceCents: totalUnits > 0 ? Math.round(totalLandedAmountCents / totalUnits) : 0,
      medianBarePriceCents,
      medianLandedPriceCents,
      minBarePriceCents: minBarePriceCents === Infinity ? 0 : minBarePriceCents,
      maxBarePriceCents,
      minLandedPriceCents: minLandedPriceCents === Infinity ? 0 : minLandedPriceCents,
      maxLandedPriceCents,
      latestBarePriceCents: latestItem?.bareUnitPriceCents ?? 0,
      latestLandedPriceCents: latestItem?.landedUnitPriceCents ?? 0,
      latestOrderDate: latestItem?.orderDate ?? null,
      orderCount: uniqueOrders.size,
      minBarePriceOrderId,
      maxBarePriceOrderId,
      minLandedPriceOrderId,
      maxLandedPriceOrderId,
      latestOrderId: latestItem?.orderId ?? null,
    };

    // 5. Compute Trend Points (by YYYY-MM)
    const monthGroups = new Map<
      string,
      {
        totalUnits: number;
        bareAmountCents: number;
        landedAmountCents: number;
        orders: Set<number>;
      }
    >();

    for (const it of filteredItems) {
      const period = it.orderDate ? it.orderDate.slice(0, 7) : '未知月份';
      const g = monthGroups.get(period) ?? {
        totalUnits: 0,
        bareAmountCents: 0,
        landedAmountCents: 0,
        orders: new Set<number>(),
      };
      g.totalUnits += it.quantity;
      g.bareAmountCents += it.amountCents;
      g.landedAmountCents += it.landedAmountCents;
      g.orders.add(it.orderId);
      monthGroups.set(period, g);
    }

    const trend: ProcurementCostTrendPoint[] = Array.from(monthGroups.entries())
      .filter(([period]) => period !== '未知月份')
      .map(([period, g]) => ({
        period,
        avgBarePriceCents: g.totalUnits > 0 ? Math.round(g.bareAmountCents / g.totalUnits) : 0,
        avgLandedPriceCents: g.totalUnits > 0 ? Math.round(g.landedAmountCents / g.totalUnits) : 0,
        totalUnits: g.totalUnits,
        orderCount: g.orders.size,
      }))
      .sort((a, b) => a.period.localeCompare(b.period));

    // 6. Compute Scatter Points
    const scatterPoints: ProcurementCostScatterPoint[] = filteredItems.map((it) => ({
      orderId: it.orderId,
      orderNo: it.orderNo,
      orderDate: it.orderDate || '',
      period: it.orderDate ? it.orderDate.slice(0, 7) : '',
      bareUnitPriceCents: it.bareUnitPriceCents,
      landedUnitPriceCents: it.landedUnitPriceCents,
      unitOtherCostCents: it.unitOtherCostCents,
      quantity: it.quantity,
      supplierName: it.supplierName,
    }));

    // 7. Compute Factors (by Supplier and by Quantity Tier)
    const supplierGroups = new Map<
      number,
      { label: string; totalUnits: number; bareAmount: number; landedAmount: number; count: number }
    >();
    for (const it of filteredItems) {
      const sg = supplierGroups.get(it.supplierId) ?? {
        label: it.supplierName,
        totalUnits: 0,
        bareAmount: 0,
        landedAmount: 0,
        count: 0,
      };
      sg.totalUnits += it.quantity;
      sg.bareAmount += it.amountCents;
      sg.landedAmount += it.landedAmountCents;
      sg.count += 1;
      supplierGroups.set(it.supplierId, sg);
    }

    const bySupplier: ProcurementCostFactorItem[] = Array.from(supplierGroups.entries())
      .map(([supId, sg]) => ({
        key: String(supId),
        label: sg.label,
        avgBarePriceCents: sg.totalUnits > 0 ? Math.round(sg.bareAmount / sg.totalUnits) : 0,
        avgLandedPriceCents: sg.totalUnits > 0 ? Math.round(sg.landedAmount / sg.totalUnits) : 0,
        count: sg.count,
      }))
      .sort((a, b) => b.count - a.count);

    const qtyTiers = [
      { key: 'tier_1', label: '1台 (零采/试订)', min: 1, max: 1 },
      { key: 'tier_2_5', label: '2-5台 (小批)', min: 2, max: 5 },
      { key: 'tier_6_19', label: '6-19台 (中批)', min: 6, max: 19 },
      { key: 'tier_20_plus', label: '20台及以上 (大批)', min: 20, max: Infinity },
    ];

    const byQuantityTier: ProcurementCostFactorItem[] = qtyTiers
      .map((tier) => {
        const matches = filteredItems.filter(
          (it) => it.quantity >= tier.min && it.quantity <= tier.max,
        );
        const units = matches.reduce((sum, it) => sum + it.quantity, 0);
        const bareAmount = matches.reduce((sum, it) => sum + it.amountCents, 0);
        const landedAmount = matches.reduce((sum, it) => sum + it.landedAmountCents, 0);
        return {
          key: tier.key,
          label: tier.label,
          avgBarePriceCents: units > 0 ? Math.round(bareAmount / units) : 0,
          avgLandedPriceCents: units > 0 ? Math.round(landedAmount / units) : 0,
          count: matches.length,
        };
      })
      .filter((t) => t.count > 0);

    // 8. Pagination
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.max(1, Math.min(100, filters.pageSize ?? 20));
    const offset = (page - 1) * pageSize;
    const paginatedItems = filteredItems.slice(offset, offset + pageSize);

    return {
      summary,
      trend,
      scatterPoints,
      factors: {
        bySupplier,
        byQuantityTier,
      },
      items: paginatedItems,
      total: filteredItems.length,
      page,
      pageSize,
    };
  }

  private emptyResult(pageSize: number): ProcurementCostAnalysisResult {
    return {
      summary: {
        totalUnits: 0,
        totalBareAmountCents: 0,
        totalLandedAmountCents: 0,
        totalOtherCostCents: 0,
        weightedAvgBarePriceCents: 0,
        weightedAvgLandedPriceCents: 0,
        medianBarePriceCents: 0,
        medianLandedPriceCents: 0,
        minBarePriceCents: 0,
        maxBarePriceCents: 0,
        minLandedPriceCents: 0,
        maxLandedPriceCents: 0,
        latestBarePriceCents: 0,
        latestLandedPriceCents: 0,
        latestOrderDate: null,
        orderCount: 0,
        minBarePriceOrderId: null,
        maxBarePriceOrderId: null,
        minLandedPriceOrderId: null,
        maxLandedPriceOrderId: null,
        latestOrderId: null,
      },
      trend: [],
      scatterPoints: [],
      factors: {
        bySupplier: [],
        byQuantityTier: [],
      },
      items: [],
      total: 0,
      page: 1,
      pageSize,
    };
  }
}
