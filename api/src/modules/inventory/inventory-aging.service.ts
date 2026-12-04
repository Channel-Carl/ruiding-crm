import {
  beijingToday,
  calculateBatchAvailable,
  isBusinessDate,
  summarizeInventoryAging,
  evaluateInventoryFocus,
  inventoryFocusSettingsSchema,
  type InventoryBacklogDetail,
  type InventoryBacklogFactItem,
  type InventoryBacklogQuery,
  type InventoryBacklogResponse,
  type InventoryBacklogTargetsResponse,
  type UpdateInventoryFocusSettings,
  type UpdateInventoryFocusDecision,
} from '@ruiding/shared';
import {
  InventoryAgingRepository,
  type InventoryBacklogAllocationRow,
} from '../../db/repositories/inventory-aging.repository';
import { calculateRemainingQuantity } from '../../lib/delivery-sql';
import { AppError } from '../../lib/errors';
import type { RequestOperationContext } from '../../lib/actor';

const DEFAULT_QUERY = { salesWindowMonths: 6, overdueAllocationDays: 60 };

function stockKey(kind: string, id: number) {
  return `${kind}:${id}`;
}
function allocationKey(row: InventoryBacklogAllocationRow) {
  return stockKey(
    row.allocation_source_type === 'on_hand_item' ? 'serial' : 'batch',
    row.inventory_id!,
  );
}
function safeSum(values: number[]) {
  const sum = values.reduce((total, value) => total + value, 0);
  if (!Number.isSafeInteger(sum)) throw new RangeError('库存统计超出安全计算范围');
  return sum;
}

export class InventoryAgingService {
  constructor(private readonly db: D1Database) {}

  private async load(query: InventoryBacklogQuery, canViewCost: boolean) {
    const nowIso = new Date().toISOString();
    const asOfDate = beijingToday(nowIso);
    const rows = await new InventoryAgingRepository(this.db).facts({
      asOfDate,
      salesWindowMonths: query.salesWindowMonths,
    });
    const allocationGroups = new Map<string, InventoryBacklogAllocationRow[]>();
    const lineAllocations = new Map<number, InventoryBacklogAllocationRow[]>();
    for (const row of rows.allocations) {
      const line = lineAllocations.get(row.contract_item_id) ?? [];
      line.push(row);
      lineAllocations.set(row.contract_item_id, line);
      if (row.inventory_id !== null && row.allocation_source_type !== 'purchase_item') {
        const key = allocationKey(row);
        const group = allocationGroups.get(key) ?? [];
        group.push(row);
        allocationGroups.set(key, group);
      }
    }

    const detailsByProduct = new Map<number, InventoryBacklogDetail[]>();
    const detailsByKey = new Map<string, InventoryBacklogDetail>();
    for (const stock of rows.stocks) {
      const key = stockKey(stock.kind, stock.id);
      const allocations = allocationGroups.get(key) ?? [];
      const issues: string[] = [];
      const agingDays =
        isBusinessDate(stock.inbound_date) && stock.inbound_date <= asOfDate
          ? Math.round((Date.parse(asOfDate) - Date.parse(stock.inbound_date)) / 86_400_000)
          : null;
      if (agingDays === null) issues.push('入库日期无效或晚于分析日');
      if (stock.inventory_mode !== stock.kind) issues.push('产品库存方式与库存记录不一致');
      if (
        safeSum(allocations.map((a) => a.allocated_quantity)) !== stock.allocated_quantity ||
        stock.allocated_quantity > stock.on_hand_quantity
      ) {
        issues.push('账面占用与活动分配或在库数量不一致');
      }
      if (allocations.some((a) => !Number.isFinite(Date.parse(a.created_at))))
        issues.push('锁库日期无效');
      const detail: InventoryBacklogDetail = {
        kind: stock.kind,
        id: stock.id,
        referenceNo: stock.reference_no,
        inboundDate: stock.inbound_date,
        agingDays,
        onHandQuantity: stock.on_hand_quantity,
        allocatedQuantity: stock.allocated_quantity,
        availableQuantity:
          stock.kind === 'serial'
            ? allocations.length === 0
              ? 1
              : 0
            : calculateBatchAvailable(stock.on_hand_quantity, stock.allocated_quantity),
        unitCostCents: stock.unit_cost_cents,
        issues,
        allocations: allocations.map((a) => ({
          id: a.id,
          contractItemId: a.contract_item_id,
          contractId: a.contract_id,
          contractNo: a.contract_no,
          allocatedQuantity: a.allocated_quantity,
          allocatedAt: a.created_at,
          longLocked:
            Date.parse(a.created_at) <
            Date.parse(nowIso) - query.overdueAllocationDays * 86_400_000,
          validDemand:
            a.active_contract === 1 &&
            a.contract_product_id === stock.product_id &&
            (stock.kind !== 'serial' || a.allocated_quantity === 1) &&
            issues.length === 0,
        })),
        longLockedQuantity: 0,
      };
      detail.longLockedQuantity = safeSum(
        detail.allocations.filter((a) => a.longLocked).map((a) => a.allocatedQuantity),
      );
      detailsByKey.set(key, detail);
      const group = detailsByProduct.get(stock.product_id) ?? [];
      group.push(detail);
      detailsByProduct.set(stock.product_id, group);
    }

    const metadata = new Map(rows.stocks.map((stock) => [stock.product_id, stock]));
    const items: InventoryBacklogResponse['items'] = [];
    for (const [productId, meta] of metadata) {
      const details = detailsByProduct.get(productId)!;
      const issues = details.flatMap((detail) =>
        detail.issues.map((issue) => `${detail.referenceNo}：${issue}`),
      );
      const relevantAllocations = rows.allocations.filter(
        (a) => a.contract_product_id === productId || a.stock_product_id === productId,
      );
      for (const allocation of relevantAllocations) {
        const detail =
          allocation.allocation_source_type === 'purchase_item'
            ? undefined
            : detailsByKey.get(allocationKey(allocation));
        if (
          !allocation.active_contract ||
          !detail ||
          allocation.contract_product_id !== allocation.stock_product_id ||
          !detail.allocations.find((a) => a.id === allocation.id)?.validDemand
        ) {
          issues.push(
            `${allocation.contract_no}：占供来源、产品或合同状态需核对${allocation.allocation_source_type === 'purchase_item' ? '（在途占供未验证）' : ''}`,
          );
        }
      }
      const demands = rows.demands
        .filter((line) => line.product_id === productId)
        .map((line) => {
          const pendingQuantity = calculateRemainingQuantity(line.quantity, line.shipped_quantity);
          const allocations = lineAllocations.get(line.id) ?? [];
          const allocatedQuantity = safeSum(allocations.map((a) => a.allocated_quantity));
          let valid = allocations.every(
            (a) =>
              a.allocation_source_type !== 'purchase_item' &&
              detailsByKey.get(allocationKey(a))?.allocations.find((entry) => entry.id === a.id)
                ?.validDemand === true,
          );
          if (line.shipped_quantity > line.quantity || allocatedQuantity > pendingQuantity) {
            issues.push(`${line.contract_no}：明细${line.id}已发或占供超过有效需求`);
            valid = false;
          }
          const dateValid =
            line.required_delivery_date !== null && isBusinessDate(line.required_delivery_date);
          if (line.required_delivery_date !== null && !dateValid)
            issues.push(`${line.contract_no}：约定交货日期无效`);
          return {
            contractItemId: line.id,
            contractId: line.contract_id,
            contractNo: line.contract_no,
            pendingQuantity,
            allocatedQuantity,
            unallocatedQuantity: valid ? pendingQuantity - allocatedQuantity : null,
            requiredDeliveryDate: line.required_delivery_date,
            overdue: dateValid ? line.required_delivery_date! < asOfDate : null,
          };
        });
      const all = summarizeInventoryAging(details);
      const availableDates = details
        .filter((d) => d.availableQuantity > 0 && d.agingDays !== null)
        .map((d) => d.inboundDate)
        .sort();
      const allocations = details.flatMap((d) => d.allocations);
      const longLocked = allocations.filter((a) => a.longLocked);
      const consistent =
        issues.length === 0 && demands.every((d) => d.unallocatedQuantity !== null);
      const unallocated = consistent ? safeSum(demands.map((d) => d.unallocatedQuantity!)) : null;
      const longValue = safeSum(
        details.map((d) => (d.unitCostCents! > 0 ? d.longLockedQuantity * d.unitCostCents! : 0)),
      );
      const unknownLong = safeSum(
        details.map((d) => (d.unitCostCents! > 0 ? 0 : d.longLockedQuantity)),
      );
      const item: InventoryBacklogFactItem = {
        productId,
        brand: meta.brand,
        model: meta.model,
        specification: meta.specification,
        inventoryMode: meta.inventory_mode,
        onHandQuantity: safeSum(details.map((d) => d.onHandQuantity)),
        availableQuantity: all.quantity,
        allocatedQuantity: safeSum(details.map((d) => d.allocatedQuantity)),
        effectiveAllocatedQuantity: consistent
          ? safeSum(demands.map((d) => d.allocatedQuantity))
          : null,
        unallocatedDemandQuantity: unallocated,
        potentialCoveredQuantity: unallocated === null ? null : Math.min(all.quantity, unallocated),
        unsupportedAvailableQuantity:
          unallocated === null ? null : Math.max(0, all.quantity - unallocated),
        longLockedQuantity: safeSum(details.map((d) => d.longLockedQuantity)),
        longLockedContractCount: new Set(longLocked.map((a) => a.contractId)).size,
        knownAvailableValueCents: canViewCost ? all.knownValueCents : null,
        knownLongLockedValueCents: canViewCost && consistent ? longValue : null,
        unknownLongLockedCostQuantity: unknownLong,
        longLockedCostComplete: unknownLong === 0 && consistent,
        unknownCostQuantity: all.unknownCostQuantity,
        costComplete: all.unknownCostQuantity === 0,
        longestAgingDays: Math.max(
          0,
          ...details.filter((d) => d.availableQuantity > 0).map((d) => d.agingDays ?? 0),
        ),
        earliestInboundDate: availableDates[0] ?? null,
        earliestAllocatedDate: allocations.map((a) => a.allocatedAt).sort()[0] ?? null,
        recentShippedQuantity: meta.recent_shipped_quantity,
        activeContractPendingQuantity: safeSum(demands.map((d) => d.pendingQuantity)),
        overduePendingQuantity: safeSum(
          demands.filter((d) => d.overdue).map((d) => d.pendingQuantity),
        ),
        missingDeliveryDateQuantity: safeSum(
          demands.filter((d) => d.overdue === null).map((d) => d.pendingQuantity),
        ),
        futureDeliveryQuantity: safeSum(
          demands
            .filter(
              (d) =>
                d.overdue === false &&
                d.requiredDeliveryDate !== null &&
                d.requiredDeliveryDate > asOfDate,
            )
            .map((d) => d.pendingQuantity),
        ),
        issues: [...new Set(issues)],
        demands,
        details: details.map((d) => ({
          ...d,
          unitCostCents: canViewCost ? d.unitCostCents : null,
        })),
      };
      items.push({
        ...item,
        focus: evaluateInventoryFocus({ ...item, details }, rows.focusSettings, canViewCost),
      });
    }
    // Cost-free response order must not preserve the repository's relative inventory values.
    items.sort((a, b) => a.productId - b.productId);
    const selected = items.filter((item) => item.focus.selected);
    const response: InventoryBacklogResponse = {
      summary: {
        asOfDate,
        minAgingDays: rows.focusSettings.minAgingDays,
        salesWindowMonths: query.salesWindowMonths,
        overdueAllocationDays: query.overdueAllocationDays,
        totalSKUCount: items.filter((item) => item.availableQuantity > 0).length,
        totalKnownAvailableValueCents: canViewCost
          ? safeSum(items.map((item) => item.knownAvailableValueCents!))
          : null,
        costComplete: items.every((item) => item.costComplete),
        longLockedContractCount: new Set(
          items.flatMap((item) =>
            item.details.flatMap((d) =>
              d.allocations.filter((a) => a.longLocked).map((a) => a.contractId),
            ),
          ),
        ).size,
        overdueContractCount: new Set(
          items.flatMap((item) =>
            item.demands.filter((d) => d.overdue && d.pendingQuantity > 0).map((d) => d.contractId),
          ),
        ).size,
      },
      focusSettings: canViewCost ? rows.focusSettings : null,
      items,
    };
    return { response, selected, asOfDate };
  }

  async backlog(query: InventoryBacklogQuery, canViewCost: boolean) {
    return (await this.load(query, canViewCost)).response;
  }

  async targets(): Promise<InventoryBacklogTargetsResponse> {
    const { response, selected, asOfDate } = await this.load(DEFAULT_QUERY, true);
    return {
      asOfDate,
      salesWindowMonths: DEFAULT_QUERY.salesWindowMonths,
      focusSettings: response.focusSettings!,
      items: selected.map((item) => {
        return {
          productId: item.productId,
          brand: item.brand,
          model: item.model,
          specification: item.specification,
          availableQuantity: item.availableQuantity,
          agedAvailableQuantity: item.focus.agedAvailableQuantity,
          longestAgingDays: item.longestAgingDays,
          knownValueCents: item.focus.knownAgedValueCents,
          costComplete: item.focus.unknownAgedCostQuantity === 0,
          decision: item.focus.decision,
          reasons: item.focus.reasons,
          warnings: item.focus.warnings,
          unallocatedDemandQuantity: item.unallocatedDemandQuantity,
          recommendedKeyword: [item.brand, item.model, item.specification]
            .filter((value) => value?.trim())
            .join(' '),
        };
      }),
    };
  }

  async updateFocusSettings(input: UpdateInventoryFocusSettings, context: RequestOperationContext) {
    const repository = new InventoryAgingRepository(this.db);
    const before = await repository.focusSettings();
    if (input.version !== before.value.version)
      throw new AppError('STALE_WRITE', '关注清单已被其他人修改，请刷新后再保存');
    const next = inventoryFocusSettingsSchema.parse({
      ...before.value,
      ...input,
      version: input.version + 1,
    });
    await repository.saveFocusSettings(before, next, context);
    return this.backlog(DEFAULT_QUERY, true);
  }

  async updateFocusDecision(
    productId: number,
    input: UpdateInventoryFocusDecision,
    context: RequestOperationContext,
  ) {
    const repository = new InventoryAgingRepository(this.db);
    const before = await repository.focusSettings();
    if (input.version !== before.value.version)
      throw new AppError('STALE_WRITE', '关注清单已被其他人修改，请刷新后再保存');
    const facts = await this.backlog(DEFAULT_QUERY, true);
    const item = facts.items.find((entry) => entry.productId === productId);
    if (!item) throw new AppError('NOT_FOUND', '该产品当前没有纳入分析的库存，请刷新清单');
    if (
      input.decision === 'include' &&
      (item.availableQuantity === 0 ||
        item.issues.length > 0 ||
        item.unallocatedDemandQuantity === null)
    )
      throw new AppError('VALIDATION_ERROR', '该产品无可用库存或数据待核对，暂不能纳入获客清单');
    const overrides = before.value.overrides.filter((entry) => entry.productId !== productId);
    if (input.decision !== 'auto') overrides.push({ productId, decision: input.decision });
    const next = inventoryFocusSettingsSchema.parse({
      ...before.value,
      version: input.version + 1,
      overrides,
    });
    await repository.saveFocusSettings(before, next, context);
    return this.backlog(DEFAULT_QUERY, true);
  }
}
