import type { SupplyChainDashboardSummary } from '@ruiding/shared';

export class SupplyChainDashboardService {
  constructor(private readonly db: D1Database) {}

  async getDashboardSummary(): Promise<SupplyChainDashboardSummary> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    // 1. 需求与缺口统计 (contract_item on performing contracts)
    const demandRows = await this.db
      .prepare(
        `SELECT 
           ci.id AS contract_item_id,
           ci.contract_id,
           ci.quantity,
           COALESCE(SUM(CASE WHEN sa.status = 'active' THEN sa.allocated_quantity ELSE 0 END), 0) AS allocated_qty,
           COALESCE(SUM(CASE WHEN do.status IN ('delivered', 'shipped') AND di.quantity IS NOT NULL THEN di.quantity ELSE 0 END), 0) AS fulfilled_qty
         FROM contract_item ci
         JOIN contract c ON c.id = ci.contract_id
         LEFT JOIN supply_allocation sa ON sa.contract_item_id = ci.id
         LEFT JOIN delivery_item di ON di.contract_item_id = ci.id
         LEFT JOIN delivery_order do ON do.id = di.delivery_order_id AND do.archived_at IS NULL
         WHERE c.status IN ('signed', 'performing') AND c.archived_at IS NULL
         GROUP BY ci.id`,
      )
      .all<{
        contract_item_id: number;
        contract_id: number;
        quantity: number;
        allocated_qty: number;
        fulfilled_qty: number;
      }>();

    let totalContractDemand = 0;
    let totalGapQuantity = 0;
    const contractsWithGapSet = new Set<number>();

    for (const r of demandRows.results ?? []) {
      totalContractDemand += r.quantity;
      const covered = Math.max(r.allocated_qty, r.fulfilled_qty);
      const gap = Math.max(0, r.quantity - covered);
      if (gap > 0) {
        totalGapQuantity += gap;
        contractsWithGapSet.add(r.contract_id);
      }
    }

    // 2. 采购与物流统计
    const poStats = await this.db
      .prepare(
        `SELECT 
           COUNT(CASE WHEN status = 'ordered' THEN 1 END) AS active_po_count
         FROM purchase_order
         WHERE archived_at IS NULL`,
      )
      .first<{ active_po_count: number }>();

    const logisticsStats = await this.db
      .prepare(
        `SELECT 
           COUNT(CASE WHEN status IN ('in_transit', 'customs') THEN 1 END) AS in_transit_count,
           COUNT(CASE WHEN status IN ('in_transit', 'customs') AND estimated_arrival_date IS NOT NULL AND estimated_arrival_date < ? THEN 1 END) AS overdue_count
         FROM purchase_logistics_batch`,
      )
      .bind(today)
      .first<{ in_transit_count: number; overdue_count: number }>();

    // 3. 库存实物与品质统计
    const itemStats = await this.db
      .prepare(
        `SELECT 
           COUNT(*) AS total_items,
           COUNT(CASE WHEN quality_status = 'qualified' AND custody_status = 'company' THEN 1 END) AS qualified_count,
           COUNT(CASE WHEN quality_status = 'pending_inspection' THEN 1 END) AS pending_inspection_count,
           COUNT(CASE WHEN quality_status = 'scrapped' THEN 1 END) AS scrap_count
         FROM inventory_item
         WHERE archived_at IS NULL`,
      )
      .first<{
        total_items: number;
        qualified_count: number;
        pending_inspection_count: number;
        scrap_count: number;
      }>();

    const batchStats = await this.db
      .prepare(`SELECT COUNT(*) AS total_batches FROM inventory_batch`)
      .first<{ total_batches: number }>();

    // 4. 交付履行统计
    const deliveryStats = await this.db
      .prepare(
        `SELECT 
           COUNT(CASE WHEN status = 'ready' THEN 1 END) AS pending_dispatch,
           COUNT(CASE WHEN status = 'shipped' THEN 1 END) AS in_transit,
           COUNT(CASE WHEN status = 'delivered' THEN 1 END) AS delivered
         FROM delivery_order
         WHERE archived_at IS NULL`,
      )
      .first<{ pending_dispatch: number; in_transit: number; delivered: number }>();

    // 5. 成本统计 (已确认 vs 待确认)
    const costEvents = await this.db
      .prepare(
        `SELECT COUNT(DISTINCT target_id) AS confirmed_count
         FROM cost_confirmation_event
         WHERE target_type = 'inventory_item' AND confirmation_status = 'confirmed'`,
      )
      .first<{ confirmed_count: number }>();

    const unallocatedCost = await this.db
      .prepare(
        `SELECT COUNT(*) AS unallocated_count
         FROM cost_component cc
         WHERE NOT EXISTS (
           SELECT 1 FROM cost_allocation_version cav
           WHERE cav.cost_component_id = cc.id AND cav.status = 'confirmed'
         )`,
      )
      .first<{ unallocated_count: number }>();

    const totalItems = itemStats?.total_items ?? 0;
    const confirmedItems = costEvents?.confirmed_count ?? 0;
    const unconfirmedItems = Math.max(0, totalItems - confirmedItems);

    // 6. 风险待办聚合
    const riskItems: SupplyChainDashboardSummary['riskItems'] = [];

    if (totalGapQuantity > 0) {
      riskItems.push({
        id: 'risk_gap',
        type: 'gap',
        title: '合同履约缺口待采购/分配',
        count: totalGapQuantity,
        severity: 'high',
        linkUrl: '/contracts',
        description: `当前有 ${contractsWithGapSet.size} 份合同存在 ${totalGapQuantity} 台物料缺口，需尽快锁定现货或下达备货采购单`,
      });
    }

    if ((logisticsStats?.overdue_count ?? 0) > 0) {
      riskItems.push({
        id: 'risk_logistics_delay',
        type: 'logistics_delay',
        title: '在途物流预计已超期',
        count: logisticsStats?.overdue_count ?? 0,
        severity: 'high',
        linkUrl: '/procurement/orders',
        description: `有 ${logisticsStats?.overdue_count} 个物流批次预计到货日期早于今日但仍未收货入库，请跟进承运商或更新ETA`,
      });
    }

    if ((itemStats?.pending_inspection_count ?? 0) > 0) {
      riskItems.push({
        id: 'risk_inspection_pending',
        type: 'inspection_pending',
        title: '待质检评定设备',
        count: itemStats?.pending_inspection_count ?? 0,
        severity: 'medium',
        linkUrl: '/inventory/items',
        description: `有 ${itemStats?.pending_inspection_count} 台设备处于「待检」状态，需质检评定合格后方可锁定发货`,
      });
    }

    if (unconfirmedItems > 0 || (unallocatedCost?.unallocated_count ?? 0) > 0) {
      riskItems.push({
        id: 'risk_unconfirmed_cost',
        type: 'unconfirmed_cost',
        title: '落地成本待分摊或确认',
        count: unconfirmedItems + (unallocatedCost?.unallocated_count ?? 0),
        severity: 'low',
        linkUrl: '/inventory/returns-adjustments',
        description: `存在 ${unconfirmedItems} 台未确认最终落地成本设备或未分摊直接费用`,
      });
    }

    return {
      demandSummary: {
        totalContractDemand,
        totalGapQuantity,
        contractsWithGap: contractsWithGapSet.size,
      },
      procurementSummary: {
        activePoCount: poStats?.active_po_count ?? 0,
        inTransitBatchCount: logisticsStats?.in_transit_count ?? 0,
        deliveryRiskCount: logisticsStats?.overdue_count ?? 0,
      },
      inventorySummary: {
        totalSerialItems: itemStats?.total_items ?? 0,
        qualifiedItems: itemStats?.qualified_count ?? 0,
        pendingInspectionItems: itemStats?.pending_inspection_count ?? 0,
        scrapItems: itemStats?.scrap_count ?? 0,
        totalBatches: batchStats?.total_batches ?? 0,
      },
      deliverySummary: {
        pendingDispatchCount: deliveryStats?.pending_dispatch ?? 0,
        inTransitDeliveryCount: deliveryStats?.in_transit ?? 0,
        deliveredCount: deliveryStats?.delivered ?? 0,
      },
      costSummary: {
        unconfirmedItemCount: unconfirmedItems,
        confirmedItemCount: confirmedItems,
        unallocatedComponentCount: unallocatedCost?.unallocated_count ?? 0,
      },
      riskItems,
    };
  }
}
