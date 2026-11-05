import {
  beijingToday,
  type InventoryBacklogFactItem,
  type InventoryBacklogQuery,
  type InventoryBacklogResponse,
  type InventoryBacklogTargetsResponse,
} from '@ruiding/shared';
import { InventoryAgingRepository } from '../../db/repositories/inventory-aging.repository';

const TARGET_BASELINE = {
  salesWindowMonths: 6,
  overdueAllocationDays: 60,
  minAgingDays: 180,
  minKnownValueCents: 5_000_000,
} as const;

export class InventoryAgingService {
  constructor(private readonly db: D1Database) {}

  private async load(
    query: InventoryBacklogQuery,
    canViewCost: boolean,
  ): Promise<{ asOfDate: string; response: InventoryBacklogResponse }> {
    const nowIso = new Date().toISOString();
    const asOfDate = beijingToday(nowIso);
    const rows = await new InventoryAgingRepository(this.db).facts({
      nowIso,
      asOfDate,
      salesWindowMonths: query.salesWindowMonths,
      overdueAllocationDays: query.overdueAllocationDays,
    });

    const allocationsByDetail = new Map<
      string,
      InventoryBacklogFactItem['details'][number]['allocations']
    >();
    for (const allocation of rows.allocations) {
      const key = `${allocation.product_id}:${allocation.kind}:${allocation.inventory_id}`;
      const list = allocationsByDetail.get(key) ?? [];
      list.push({
        contractId: allocation.contract_id,
        contractNo: allocation.contract_no,
        allocatedQuantity: allocation.allocated_quantity,
        allocatedAt: allocation.allocated_at,
        overdue: allocation.overdue === 1,
      });
      allocationsByDetail.set(key, list);
    }

    const detailsByProduct = new Map<number, InventoryBacklogFactItem['details']>();
    for (const detail of rows.details) {
      const list = detailsByProduct.get(detail.product_id) ?? [];
      list.push({
        kind: detail.kind,
        id: detail.id,
        referenceNo: detail.reference_no,
        inboundDate: detail.inbound_date,
        agingDays: detail.aging_days,
        availableQuantity: detail.available_quantity,
        allocatedQuantity: detail.allocated_quantity,
        overdueAllocatedQuantity: detail.overdue_allocated_quantity,
        unitCostCents: canViewCost ? detail.unit_cost_cents : null,
        allocations:
          allocationsByDetail.get(`${detail.product_id}:${detail.kind}:${detail.id}`) ?? [],
      });
      detailsByProduct.set(detail.product_id, list);
    }

    const items: InventoryBacklogFactItem[] = rows.facts.map((row) => ({
      productId: row.product_id,
      brand: row.brand,
      model: row.model,
      specification: row.specification,
      inventoryMode: row.inventory_mode,
      availableQuantity: row.available_quantity,
      allocatedQuantity: row.allocated_quantity,
      overdueAllocatedQuantity: row.overdue_allocated_quantity,
      overdueAllocatedContractCount: row.overdue_allocated_contract_count,
      knownAvailableValueCents: canViewCost ? row.known_available_value_cents : null,
      knownOverdueAllocatedValueCents: canViewCost ? row.known_overdue_allocated_value_cents : null,
      unknownCostQuantity: row.unknown_cost_quantity,
      costComplete: row.unknown_cost_quantity === 0,
      longestAgingDays: row.longest_aging_days,
      earliestInboundDate: row.earliest_inbound_date,
      earliestAllocatedDate: row.earliest_allocated_date,
      recentShippedQuantity: row.recent_shipped_quantity,
      activeContractPendingQuantity: row.active_contract_pending_quantity,
      details: detailsByProduct.get(row.product_id) ?? [],
    }));
    const availableItems = items.filter((item) => item.availableQuantity > 0);

    return {
      asOfDate,
      response: {
        summary: {
          salesWindowMonths: query.salesWindowMonths,
          overdueAllocationDays: query.overdueAllocationDays,
          totalSKUCount: availableItems.length,
          totalKnownAvailableValueCents: canViewCost
            ? availableItems.reduce((sum, item) => sum + (item.knownAvailableValueCents ?? 0), 0)
            : null,
          costComplete: availableItems.every((item) => item.costComplete),
        },
        items,
      },
    };
  }

  async backlog(query: InventoryBacklogQuery, canViewCost: boolean) {
    return (await this.load(query, canViewCost)).response;
  }

  async targets(): Promise<InventoryBacklogTargetsResponse> {
    const { asOfDate, response } = await this.load(
      {
        salesWindowMonths: TARGET_BASELINE.salesWindowMonths,
        overdueAllocationDays: TARGET_BASELINE.overdueAllocationDays,
      },
      true,
    );
    return {
      asOfDate,
      salesWindowMonths: TARGET_BASELINE.salesWindowMonths,
      selectionBasis: {
        minAgingDays: TARGET_BASELINE.minAgingDays,
        requireZeroShipment: true,
        requireNoPendingContract: true,
        minKnownValueCents: TARGET_BASELINE.minKnownValueCents,
      },
      items: response.items
        .filter(
          (item) =>
            item.availableQuantity > 0 &&
            item.longestAgingDays >= TARGET_BASELINE.minAgingDays &&
            item.recentShippedQuantity === 0 &&
            item.activeContractPendingQuantity === 0 &&
            (item.knownAvailableValueCents ?? 0) >= TARGET_BASELINE.minKnownValueCents,
        )
        .map((item) => ({
          productId: item.productId,
          brand: item.brand,
          model: item.model,
          specification: item.specification,
          availableQuantity: item.availableQuantity,
          longestAgingDays: item.longestAgingDays,
          knownValueCents: item.knownAvailableValueCents,
          recommendedKeyword: [item.brand, item.model, item.specification]
            .filter((value): value is string => Boolean(value?.trim()))
            .join(' '),
        })),
    };
  }
}
