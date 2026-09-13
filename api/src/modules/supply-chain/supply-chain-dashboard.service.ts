import type { SupplyChainDashboardSummary } from '@ruiding/shared';
import { AllocationRepository } from '../../db/repositories/allocation.repository';

export interface SupplyChainDashboardAccess {
  demand: boolean;
  procurement: boolean;
  inventory: boolean;
  delivery: boolean;
  cost: boolean;
}

export class SupplyChainDashboardService {
  constructor(private readonly db: D1Database) {}

  async getDashboardSummary(
    access: SupplyChainDashboardAccess,
  ): Promise<SupplyChainDashboardSummary> {
    const today = new Date().toISOString().slice(0, 10);
    const result: SupplyChainDashboardSummary = { riskItems: [] };

    if (access.demand) {
      // 合同页与首页共用 AllocationRepository 的唯一履约口径，
      // 避免交付明细与分配明细直接联表导致多对多倍增。
      const demandRows = await new AllocationRepository(this.db).getActiveContractSupplyOverview();
      let totalContractDemand = 0;
      let totalGapQuantity = 0;
      const contractsWithGap = new Set<number>();

      for (const row of demandRows) {
        totalContractDemand += row.contractQuantity;
        if (row.openGapQuantity !== null && row.openGapQuantity > 0) {
          totalGapQuantity += row.openGapQuantity;
          contractsWithGap.add(row.contractId);
        }
      }

      result.demandSummary = {
        totalContractDemand,
        totalGapQuantity,
        contractsWithGap: contractsWithGap.size,
      };
      if (totalGapQuantity > 0) {
        result.riskItems.push({
          id: 'risk_gap',
          type: 'gap',
          title: '合同履约缺口待采购/分配',
          count: totalGapQuantity,
          severity: 'high',
          linkUrl: '/contracts',
          description: `当前有 ${contractsWithGap.size} 份合同存在 ${totalGapQuantity} 台物料缺口，需尽快锁定现货或下达备货采购单`,
        });
      }
    }

    if (access.procurement) {
      const [poStats, logisticsStats] = await Promise.all([
        this.db
          .prepare(
            `SELECT COUNT(CASE WHEN status = 'ordered' THEN 1 END) AS active_po_count
             FROM purchase_order
             WHERE archived_at IS NULL`,
          )
          .first<{ active_po_count: number }>(),
        this.db
          .prepare(
            `SELECT
               COUNT(CASE WHEN status IN ('in_transit', 'customs') THEN 1 END) AS in_transit_count,
               COUNT(CASE WHEN status IN ('in_transit', 'customs')
                           AND estimated_arrival_date IS NOT NULL
                           AND estimated_arrival_date < ? THEN 1 END) AS overdue_count
             FROM purchase_logistics_batch`,
          )
          .bind(today)
          .first<{ in_transit_count: number; overdue_count: number }>(),
      ]);

      result.procurementSummary = {
        activePoCount: poStats?.active_po_count ?? 0,
        inTransitBatchCount: logisticsStats?.in_transit_count ?? 0,
        deliveryRiskCount: logisticsStats?.overdue_count ?? 0,
      };
      if ((logisticsStats?.overdue_count ?? 0) > 0) {
        result.riskItems.push({
          id: 'risk_logistics_delay',
          type: 'logistics_delay',
          title: '在途物流预计已超期',
          count: logisticsStats?.overdue_count ?? 0,
          severity: 'high',
          linkUrl: '/purchase-orders',
          description: `有 ${logisticsStats?.overdue_count} 个物流批次预计到货日期早于今日但仍未收货入库，请跟进承运商或更新 ETA`,
        });
      }
    }

    let totalItems = 0;
    if (access.inventory || access.cost) {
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
      totalItems = itemStats?.total_items ?? 0;

      if (access.inventory) {
        const batchStats = await this.db
          .prepare(`SELECT COUNT(*) AS total_batches FROM inventory_batch`)
          .first<{ total_batches: number }>();
        result.inventorySummary = {
          totalSerialItems: totalItems,
          qualifiedItems: itemStats?.qualified_count ?? 0,
          pendingInspectionItems: itemStats?.pending_inspection_count ?? 0,
          scrapItems: itemStats?.scrap_count ?? 0,
          totalBatches: batchStats?.total_batches ?? 0,
        };
        if ((itemStats?.pending_inspection_count ?? 0) > 0) {
          result.riskItems.push({
            id: 'risk_inspection_pending',
            type: 'inspection_pending',
            title: '待质检评定设备',
            count: itemStats?.pending_inspection_count ?? 0,
            severity: 'medium',
            linkUrl: '/inventory',
            description: `有 ${itemStats?.pending_inspection_count} 台设备处于「待检」状态，需质检评定合格后方可锁定发货`,
          });
        }
      }
    }

    if (access.delivery) {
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
      result.deliverySummary = {
        pendingDispatchCount: deliveryStats?.pending_dispatch ?? 0,
        inTransitDeliveryCount: deliveryStats?.in_transit ?? 0,
        deliveredCount: deliveryStats?.delivered ?? 0,
      };
    }

    if (access.cost) {
      const [costEvents, unallocatedCost] = await Promise.all([
        this.db
          .prepare(
            `SELECT COUNT(DISTINCT target_id) AS confirmed_count
             FROM cost_confirmation_event
             WHERE target_type = 'inventory_item' AND confirmation_status = 'confirmed'`,
          )
          .first<{ confirmed_count: number }>(),
        this.db
          .prepare(
            `SELECT COUNT(*) AS unallocated_count
             FROM cost_component cc
             WHERE NOT EXISTS (
               SELECT 1 FROM cost_allocation_version cav
               WHERE cav.cost_component_id = cc.id AND cav.status = 'confirmed'
             )`,
          )
          .first<{ unallocated_count: number }>(),
      ]);
      const confirmedItems = costEvents?.confirmed_count ?? 0;
      const unconfirmedItems = Math.max(0, totalItems - confirmedItems);
      result.costSummary = {
        unconfirmedItemCount: unconfirmedItems,
        confirmedItemCount: confirmedItems,
        unallocatedComponentCount: unallocatedCost?.unallocated_count ?? 0,
      };
      if (unconfirmedItems > 0 || (unallocatedCost?.unallocated_count ?? 0) > 0) {
        result.riskItems.push({
          id: 'risk_unconfirmed_cost',
          type: 'unconfirmed_cost',
          title: '落地成本待分摊或确认',
          count: unconfirmedItems + (unallocatedCost?.unallocated_count ?? 0),
          severity: 'low',
          linkUrl: '/inventory/returns-adjustments',
          description: `存在 ${unconfirmedItems} 台未确认最终落地成本设备或未分摊直接费用`,
        });
      }
    }

    return result;
  }
}
