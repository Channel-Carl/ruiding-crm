import { classifyContribution } from '../../lib/contribution-classification';
import {
  beijingToday,
  type ContributionDetails,
  type ContributionLine,
  type ContributionRow,
  type ProfitContribution,
  type ProfitContributionQuery,
} from '@ruiding/shared';
import { ProfitContributionRepository } from '../../db/repositories/profit-contribution.repository';
import { AppError } from '../../lib/errors';
import { sumProfitAmounts } from '../../lib/profit-math';
import { ContractMarginService } from './contract-margin.service';
import { contributionPeriods } from '../../lib/contribution-periods';

interface Group {
  row: ContributionRow;
  contracts: Set<number>;
  pending: Set<number>;
  estimated: Set<number>;
  cases: Set<number>;
  assets: Map<number, Set<number>>;
  lines: ContributionLine[];
  monthlySales: Map<string, number>;
  monthlyCost: Map<string, number>;
  monthlyPending: Map<string, boolean>;
}
interface Access {
  inventory: boolean;
  repairs: boolean;
}

const sum = sumProfitAmounts;
const total = (rows: ContributionRow[], key: 'salesCents' | 'knownInventoryValueCents') =>
  sum(rows.map((row) => row[key]!));

function generateMonthRange(startMonth: string, endMonth: string): string[] {
  const result: string[] = [];
  const startParts = startMonth.split('-');
  const endParts = endMonth.split('-');
  let curYear = Number(startParts[0] ?? '2026');
  let curM = Number(startParts[1] ?? '1');
  const endYear = Number(endParts[0] ?? '2026');
  const endM = Number(endParts[1] ?? '12');
  while (curYear < endYear || (curYear === endYear && curM <= endM)) {
    result.push(`${curYear}-${String(curM).padStart(2, '0')}`);
    curM += 1;
    if (curM > 12) {
      curM = 1;
      curYear += 1;
    }
  }
  return result;
}

function groupKey(
  dimension: ProfitContributionQuery['dimension'],
  product: { id: number; brand: string; brand_normalized: string } | undefined,
  missingBrand: string,
): string {
  const brandKey = product?.brand_normalized ?? `unlinked:${missingBrand.trim().toLowerCase()}`;
  return dimension === 'brand'
    ? `brand:${brandKey}`
    : product
      ? `product:${product.id}`
      : `unlinked:${brandKey}`;
}

export class ProfitContributionService {
  constructor(private readonly db: D1Database) {}

  private async analyze(query: ProfitContributionQuery, access: Access, targetGroupKey?: string) {
    const repo = new ProfitContributionRepository(this.db);
    const [candidates, products, inventory, repairs, available] = await Promise.all([
      repo.contracts(query.startMonth, query.endMonth),
      repo.products(),
      access.inventory ? repo.inventory() : Promise.resolve([]),
      access.repairs ? repo.repairs(query.startMonth, query.endMonth) : Promise.resolve([]),
      access.inventory ? repo.availableInventory() : Promise.resolve([]),
    ]);
    const catalog = new Map(products.map((product) => [product.id, product]));
    let contracts = candidates;
    if (targetGroupKey) {
      const items = await repo.groupItems(candidates.map((contract) => contract.id));
      const related = new Set(
        items
          .filter(
            (item) =>
              groupKey(
                query.dimension,
                item.product_id === null ? undefined : catalog.get(item.product_id),
                item.brand_snapshot,
              ) === targetGroupKey,
          )
          .map((item) => item.contract_id),
      );
      contracts = candidates.filter((contract) => related.has(contract.id));
    }
    const groups = new Map<string, Group>();
    const monthRange = generateMonthRange(query.startMonth, query.endMonth);
    const groupFor = (productId: number | null, missingBrand = '未关联产品') => {
      const product = productId === null ? undefined : catalog.get(productId);
      if (productId !== null && !product)
        throw new AppError('VALIDATION_ERROR', '产品关联已失效，请核对原始资料');
      const brand = product?.brand ?? missingBrand;
      const key = groupKey(query.dimension, product, missingBrand);
      let group = groups.get(key);
      if (!group) {
        const label =
          query.dimension === 'brand'
            ? brand
            : product
              ? `${product.brand} ${product.model}${product.specification ? ` · ${product.specification}` : ''}`
              : `${brand} · 未关联产品`;
        group = {
          row: {
            category: 'no_sales',
            availableInventoryQuantity: access.inventory ? 0 : null,
            availableInventoryValueCents: access.inventory ? 0 : null,
            longestAvailableDays: null,
            clues: [],
            key,
            label,
            brand,
            productId: query.dimension === 'product' ? productId : null,
            salesCents: 0,
            quantity: 0,
            contractCount: 0,
            procurementCostCents: 0,
            marginCents: 0,
            marginRatePct: null,
            contributionCents: 0,
            pendingContractCount: 0,
            estimatedContractCount: 0,
            inventoryQuantity: 0,
            inventoryValueCents: 0,
            knownInventoryValueCents: 0,
            pendingInventoryQuantity: 0,
            oldestInboundDate: null,
            repairCaseCount: 0,
            repairAssetCount: 0,
            repeatRepairAssetCount: 0,
            afterSalesCostCents: 0,
            monthly: [],
          },
          contracts: new Set(),
          pending: new Set(),
          estimated: new Set(),
          cases: new Set(),
          assets: new Map(),
          lines: [],
          monthlySales: new Map(),
          monthlyCost: new Map(),
          monthlyPending: new Map(),
        };
        groups.set(key, group);
      }
      return group;
    };
    const productSales = new Map<number, number>();
    const emptyContracts: number[] = [];
    const marginService = new ContractMarginService(this.db);
    const breakdowns = await marginService.getBreakdowns(contracts.map((contract) => contract.id));
    for (const contract of contracts) {
      const result = breakdowns.get(contract.id)!;

      if (!result.items.length) emptyContracts.push(contract.id);
      const seenProducts = new Set<number>();
      for (const item of result.items) {
        const group = groupFor(item.product_id, item.brand_snapshot);
        const sales = sum([Number(BigInt(item.unit_price_cents) * BigInt(item.quantity))]);
        const costOwner = item.product_id !== null && !seenProducts.has(item.product_id);
        const cost = item.product_id === null ? null : result.productCosts.get(item.product_id);
        if (item.product_id !== null && cost === undefined)
          throw new AppError('VALIDATION_ERROR', '商品缺少核算结果，请核对合同');
        if (item.product_id !== null)
          productSales.set(item.product_id, sum([productSales.get(item.product_id) ?? 0, sales]));
        group.row.salesCents = sum([group.row.salesCents, sales]);
        group.row.quantity += item.quantity;
        group.contracts.add(contract.id);
        if (cost === null || result.margin.status === 'pending') group.pending.add(contract.id);
        if (result.margin.status === 'estimated') group.estimated.add(contract.id);
        if (costOwner) {
          group.row.procurementCostCents = sum([group.row.procurementCostCents!, cost ?? 0]);
          seenProducts.add(item.product_id!);
        }
        const mKey = contract.month;
        group.monthlySales.set(mKey, (group.monthlySales.get(mKey) ?? 0) + sales);
        if (cost === null || result.margin.status === 'pending') {
          group.monthlyPending.set(mKey, true);
        }
        if (costOwner) {
          group.monthlyCost.set(mKey, (group.monthlyCost.get(mKey) ?? 0) + (cost ?? 0));
        }
        group.lines.push({
          contractId: contract.id,
          contractNo: contract.contract_no,
          itemId: item.id,
          productId: item.product_id,
          label: `${item.brand_snapshot} ${item.model_snapshot}`,
          quantity: item.quantity,
          salesCents: sales,
          productCostCents: costOwner ? cost! : null,
          costOwner,
          problems: result.margin.problems,
        });
      }
    }
    for (const stock of inventory) {
      const group = groupFor(stock.product_id);
      group.row.inventoryQuantity = group.row.inventoryQuantity! + stock.quantity;
      group.row.knownInventoryValueCents = sum([
        group.row.knownInventoryValueCents!,
        stock.known_value,
      ]);
      group.row.pendingInventoryQuantity =
        group.row.pendingInventoryQuantity! + stock.pending_quantity;
      if (!group.row.oldestInboundDate || stock.oldest_date < group.row.oldestInboundDate)
        group.row.oldestInboundDate = stock.oldest_date;
    }
    const today = beijingToday();
    // A shorter selected window cannot establish six months without a sale.
    const sixMonthsCovered = monthRange.length >= 6 && query.endMonth < today.slice(0, 7);
    for (const stock of available) {
      const row = groupFor(stock.product_id).row;
      row.availableInventoryQuantity! += stock.quantity;
      row.availableInventoryValueCents =
        row.availableInventoryValueCents === null || stock.pending_quantity > 0
          ? null
          : sum([row.availableInventoryValueCents, stock.known_value]);
      const days = Math.max(
        0,
        Math.floor((Date.parse(today) - Date.parse(stock.oldest_date)) / 86400000),
      );
      row.longestAvailableDays = Math.max(row.longestAvailableDays ?? 0, days);
      if (
        sixMonthsCovered &&
        (productSales.get(stock.product_id) ?? 0) === 0 &&
        days > query.stockAgeDays &&
        !row.clues.includes('长库龄无成交')
      )
        row.clues.push('长库龄无成交');
    }
    for (const repair of repairs) {
      const group = groupFor(repair.product_id);
      group.cases.add(repair.case_id);
      const cases = group.assets.get(repair.asset_id) ?? new Set<number>();
      cases.add(repair.case_id);
      group.assets.set(repair.asset_id, cases);
    }
    for (const group of groups.values()) {
      const {
        row,
        contracts: ids,
        pending,
        estimated,
        cases,
        assets,
        monthlySales,
        monthlyCost,
        monthlyPending,
      } = group;
      row.contractCount = ids.size;
      row.pendingContractCount = pending.size;
      row.estimatedContractCount = estimated.size;
      row.procurementCostCents = pending.size ? null : row.procurementCostCents;
      row.marginCents =
        row.procurementCostCents === null ? null : sum([row.salesCents, -row.procurementCostCents]);
      row.marginRatePct =
        row.marginCents === null || row.salesCents === 0
          ? null
          : (row.marginCents / row.salesCents) * 100;
      row.inventoryValueCents = row.pendingInventoryQuantity ? null : row.knownInventoryValueCents;
      row.repairCaseCount = cases.size;
      if (access.repairs && cases.size >= query.repairCount) row.clues.push('维修频次偏高');
      row.repairAssetCount = assets.size;
      row.repeatRepairAssetCount = [...assets.values()].filter(
        (assetCases) => assetCases.size > 1,
      ).length;
      // 维修支出尚未建账；没有记录不补造支出，有维修记录也不把收费/配件报价当成本。
      row.afterSalesCostCents = cases.size ? null : 0;
      row.contributionCents =
        query.includeAfterSales && row.afterSalesCostCents === null ? null : row.marginCents;
      row.monthly = monthRange.map((m) => {
        const salesCents = monthlySales.get(m) ?? 0;
        const isPending = monthlyPending.get(m) ?? false;
        const costCents = isPending ? null : (monthlyCost.get(m) ?? 0);
        const marginCents = costCents === null ? null : salesCents - costCents;
        const marginRatePct =
          marginCents === null || salesCents === 0 ? null : (marginCents / salesCents) * 100;
        return {
          month: m,
          salesCents,
          procurementCostCents: costCents,
          marginCents,
          marginRatePct,
        };
      });
    }
    for (const { row } of groups.values())
      row.category = classifyContribution(row.salesCents, row.marginRatePct, query);
    const keyword = query.q.toLowerCase();
    const selected = [...groups.values()].filter(
      (group) => !keyword || group.row.label.toLowerCase().includes(keyword),
    );
    selected.sort(
      (a, b) =>
        (b.row.contributionCents ?? -Infinity) - (a.row.contributionCents ?? -Infinity) ||
        b.row.salesCents - a.row.salesCents ||
        a.row.key.localeCompare(b.row.key),
    );
    return { selected, emptyContracts };
  }

  async get(
    query: ProfitContributionQuery,
    access: Access = { inventory: true, repairs: true },
  ): Promise<ProfitContribution> {
    const { selected, emptyContracts } = await this.analyze(query, access);
    const groups = selected.map((group) => group.row);
    const ids = new Set(selected.flatMap((group) => [...group.contracts]));
    const pending = new Set(selected.flatMap((group) => [...group.pending]));
    const cases = new Set(selected.flatMap((group) => [...group.cases]));
    const assets = new Map<number, Set<number>>();
    for (const group of selected)
      for (const [id, assetCases] of group.assets) {
        const combined = assets.get(id) ?? new Set<number>();
        for (const caseId of assetCases) combined.add(caseId);
        assets.set(id, combined);
      }
    const knownMarginCents = sum(
      groups.flatMap((row) => (row.marginCents === null ? [] : [row.marginCents])),
    );
    const incomplete = pending.size > 0 || emptyContracts.length > 0;
    const monthRange = generateMonthRange(query.startMonth, query.endMonth);
    const summaryMonthly = monthRange.map((m) => {
      const salesCents = groups.reduce((acc, row) => {
        const pt = row.monthly.find((p) => p.month === m);
        return acc + (pt?.salesCents ?? 0);
      }, 0);
      const anyPending = groups.some((row) => {
        const pt = row.monthly.find((p) => p.month === m);
        return pt?.marginCents === null;
      });
      const knownMargin = groups.reduce((acc, row) => {
        const pt = row.monthly.find((p) => p.month === m);
        return acc + (pt?.marginCents ?? 0);
      }, 0);
      const marginCents = anyPending ? null : knownMargin;
      const marginRatePct =
        marginCents === null || salesCents === 0 ? null : (marginCents / salesCents) * 100;
      return {
        month: m,
        salesCents,
        procurementCostCents: anyPending ? null : salesCents - knownMargin,
        marginCents,
        marginRatePct,
      };
    });
    const repo = new ProfitContributionRepository(this.db);
    const prior = await repo.priorYearSummary(query.startMonth, query.endMonth);
    const currentSales = total(groups, 'salesCents');
    const salesYoYPct =
      prior.priorSalesCents > 0
        ? ((currentSales - prior.priorSalesCents) / prior.priorSalesCents) * 100
        : null;
    const currentRepairs = cases.size;
    const repairYoYPct =
      access.repairs && prior.priorRepairCount > 0
        ? ((currentRepairs - prior.priorRepairCount) / prior.priorRepairCount) * 100
        : null;
    const report: ProfitContribution = {
      thresholds: {
        highSalesCents: query.highSalesCents,
        highMarginRatePct: query.highMarginRatePct,
      },
      visibility: access,
      dimension: query.dimension,
      startMonth: query.startMonth,
      endMonth: query.endMonth,
      includeAfterSales: query.includeAfterSales,
      inventoryAsOf: beijingToday(),
      summary: {
        salesCents: currentSales,
        knownMarginCents,
        marginCents: incomplete ? null : knownMarginCents,
        contributionCents:
          incomplete || groups.some((row) => row.contributionCents === null)
            ? null
            : sum(groups.map((row) => row.contributionCents!)),
        contractCount: ids.size + emptyContracts.length,
        pendingContractCount: pending.size + emptyContracts.length,
        emptyContractCount: emptyContracts.length,
        inventoryValueCents: groups.some((row) => row.inventoryValueCents === null)
          ? null
          : total(groups, 'knownInventoryValueCents'),
        knownInventoryValueCents: total(groups, 'knownInventoryValueCents'),
        pendingInventoryQuantity: groups.reduce(
          (value, row) => value + row.pendingInventoryQuantity!,
          0,
        ),
        repairCaseCount: cases.size,
        repairAssetCount: assets.size,
        repeatRepairAssetCount: [...assets.values()].filter((assetCases) => assetCases.size > 1)
          .length,
        monthly: summaryMonthly,
        salesYoYPct,
        repairYoYPct,
      },
      groups,
      items: groups.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
      total: groups.length,
      page: query.page,
      pageSize: query.pageSize,
    };
    if (!access.inventory) {
      for (const row of groups) {
        row.inventoryQuantity =
          row.inventoryValueCents =
          row.knownInventoryValueCents =
          row.pendingInventoryQuantity =
            null;
        row.oldestInboundDate = null;
      }
      report.summary.inventoryValueCents =
        report.summary.knownInventoryValueCents =
        report.summary.pendingInventoryQuantity =
          null;
    }
    if (!access.repairs) {
      for (const row of groups)
        row.repairCaseCount =
          row.repairAssetCount =
          row.repeatRepairAssetCount =
          row.afterSalesCostCents =
            null;
      report.summary.repairCaseCount =
        report.summary.repairAssetCount =
        report.summary.repeatRepairAssetCount =
          null;
    }
    const granularity = query.granularity ?? 'month';
    report.summary.monthly = contributionPeriods(report.summary.monthly, granularity);
    for (const row of groups) {
      row.monthly = contributionPeriods(row.monthly, granularity);
    }
    return report;
  }

  async details(
    query: ProfitContributionQuery,
    access: Access = { inventory: true, repairs: true },
  ): Promise<ContributionDetails> {
    const { selected } = await this.analyze(query, access, query.groupKey);
    const group = selected.find((item) => item.row.key === query.groupKey);
    if (!group) throw new AppError('NOT_FOUND', '该分组已不存在，请刷新看板');
    return {
      items: group.lines.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
      total: group.lines.length,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
