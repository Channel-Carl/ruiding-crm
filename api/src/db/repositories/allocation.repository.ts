import {
  calculateContractItemSupplyGap,
  type ContractItemSupplyGapCalculationResult,
  type CreateSupplyAllocationInput,
  type SupplyAllocationQuery,
  type VerifyFulfillmentBaselineInput,
} from '@ruiding/shared';

export interface ContractItemSupplyDetail extends ContractItemSupplyGapCalculationResult {
  contractItemId: number;
  contractId: number;
  seqNo: number;
  brandSnapshot: string;
  modelSnapshot: string;
  description: string;
  contractQuantity: number;
  baseline: {
    historicalFulfilledQuantity: number;
    evidenceNotes: string;
    verifiedAt: string;
    verifiedByName?: string;
  } | null;
  allocations: Array<{
    id: number;
    allocationSourceType: string;
    allocatedQuantity: number;
    inventoryItemId?: number;
    inventoryBatchId?: number;
    purchaseOrderItemId?: number;
    serialNo?: string;
    batchNo?: string;
    purchaseOrderNo?: string;
    createdAt: string;
  }>;
}

export class AllocationRepository {
  constructor(private readonly db: D1Database) {}

  async getContractItemSupplyOverview(contractItemId: number): Promise<ContractItemSupplyDetail | null> {
    const item = await this.db
      .prepare(
        `SELECT 
          ci.*,
          p.id AS actual_product_id,
          p.is_active AS product_is_active
        FROM contract_item ci
        LEFT JOIN product p ON p.id = ci.product_id
        WHERE ci.id = ?`,
      )
      .bind(contractItemId)
      .first<any>();

    if (!item) return null;

    const hasConfiguredProduct = Boolean(item.actual_product_id && item.product_is_active);

    // 历史核对基线
    const baseline = await this.db
      .prepare(
        `SELECT b.*, a.display_name AS verified_by_name
        FROM contract_item_fulfillment_baseline b
        JOIN account a ON a.id = b.verified_by_account_id
        WHERE b.contract_item_id = ?`,
      )
      .bind(contractItemId)
      .first<any>();

    // 有效分配
    const allocRes = await this.db
      .prepare(
        `SELECT 
          sa.*,
          ii.serial_no,
          ib.batch_no,
          po.order_no AS purchase_order_no
        FROM supply_allocation sa
        LEFT JOIN inventory_item ii ON ii.id = sa.inventory_item_id
        LEFT JOIN inventory_batch ib ON ib.id = sa.inventory_batch_id
        LEFT JOIN purchase_order_item poi ON poi.id = sa.purchase_order_item_id
        LEFT JOIN purchase_order po ON po.id = poi.purchase_order_id
        WHERE sa.contract_item_id = ? AND sa.status = 'active'
        ORDER BY sa.id ASC`,
      )
      .bind(contractItemId)
      .all<any>();

    const activeAllocations = allocRes.results ?? [];

    let activeOnHandAllocated = 0;
    let activePurchaseAllocated = 0;

    for (const a of activeAllocations) {
      if (a.allocation_source_type === 'on_hand_item' || a.allocation_source_type === 'on_hand_batch') {
        activeOnHandAllocated += a.allocated_quantity;
      } else if (a.allocation_source_type === 'purchase_item') {
        activePurchaseAllocated += a.allocated_quantity;
      }
    }

    const gapCalc = calculateContractItemSupplyGap({
      contractQuantity: item.quantity,
      baselineFulfilledQuantity: baseline ? baseline.historical_fulfilled_quantity : null,
      deliveredQuantity: 0, // 后续交付模块接通后统计
      activeOnHandAllocated,
      activePurchaseAllocated,
      hasConfiguredProduct,
    });

    return {
      contractItemId: item.id,
      contractId: item.contract_id,
      seqNo: item.seq_no,
      brandSnapshot: item.brand_snapshot,
      modelSnapshot: item.model_snapshot,
      description: item.description,
      contractQuantity: item.quantity,
      baseline: baseline
        ? {
            historicalFulfilledQuantity: baseline.historical_fulfilled_quantity,
            evidenceNotes: baseline.evidence_notes,
            verifiedAt: baseline.verified_at,
            verifiedByName: baseline.verified_by_name,
          }
        : null,
      allocations: activeAllocations.map((a: any) => ({
        id: a.id,
        allocationSourceType: a.allocation_source_type,
        allocatedQuantity: a.allocated_quantity,
        inventoryItemId: a.inventory_item_id ?? undefined,
        inventoryBatchId: a.inventory_batch_id ?? undefined,
        purchaseOrderItemId: a.purchase_order_item_id ?? undefined,
        serialNo: a.serial_no ?? undefined,
        batchNo: a.batch_no ?? undefined,
        purchaseOrderNo: a.purchase_order_no ?? undefined,
        createdAt: a.created_at,
      })),
      ...gapCalc,
    };
  }

  async getContractSupplyOverview(contractId: number): Promise<ContractItemSupplyDetail[]> {
    const items = await this.db
      .prepare(`SELECT id FROM contract_item WHERE contract_id = ? ORDER BY seq_no ASC`)
      .bind(contractId)
      .all<{ id: number }>();

    const results: ContractItemSupplyDetail[] = [];
    for (const item of items.results ?? []) {
      const overview = await this.getContractItemSupplyOverview(item.id);
      if (overview) {
        results.push(overview);
      }
    }
    return results;
  }

  async verifyBaseline(
    contractItemId: number,
    input: VerifyFulfillmentBaselineInput,
    actorId: number,
  ): Promise<void> {
    const now = new Date().toISOString();

    const item = await this.db
      .prepare(`SELECT quantity FROM contract_item WHERE id = ?`)
      .bind(contractItemId)
      .first<{ quantity: number }>();

    if (!item) throw new Error('合同明细不存在');
    if (input.historicalFulfilledQuantity > item.quantity) {
      throw new Error(`历史履约数量 ${input.historicalFulfilledQuantity} 不能超出合同明细数量 ${item.quantity}`);
    }

    await this.db
      .prepare(
        `INSERT INTO contract_item_fulfillment_baseline (
          contract_item_id, historical_fulfilled_quantity, verified_by_account_id,
          evidence_notes, verified_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(contract_item_id) DO UPDATE SET
          historical_fulfilled_quantity = excluded.historical_fulfilled_quantity,
          verified_by_account_id = excluded.verified_by_account_id,
          evidence_notes = excluded.evidence_notes,
          verified_at = excluded.verified_at,
          updated_at = excluded.updated_at`,
      )
      .bind(
        contractItemId,
        input.historicalFulfilledQuantity,
        actorId,
        input.evidenceNotes,
        now,
        now,
        now,
      )
      .run();
  }

  async createSupplyAllocation(
    input: CreateSupplyAllocationInput,
    actorId: number,
  ): Promise<number> {
    const now = new Date().toISOString();

    const overview = await this.getContractItemSupplyOverview(input.contractItemId);
    if (!overview) throw new Error('合同明细不存在');

    if (!overview.hasConfiguredProduct) {
      throw new Error('该合同明细关联的产品未配置或已停用，不可锁定供应');
    }

    if (overview.baselineStatus !== 'verified') {
      throw new Error('历史履约基线尚未核对，系统拒绝分配供应（防止超额采购或交付）');
    }

    if (overview.openGapQuantity === null || overview.openGapQuantity < input.allocatedQuantity) {
      throw new Error(`分配数量 ${input.allocatedQuantity} 超出未落实供应缺口 ${overview.openGapQuantity ?? 0}`);
    }

    if (input.allocationSourceType === 'on_hand_item') {
      if (!input.inventoryItemId) throw new Error('必须指定现货设备 ID');
      if (input.allocatedQuantity !== 1) throw new Error('序列号设备单台分配数量必须为 1');

      const invItem = await this.db
        .prepare(`SELECT * FROM inventory_item WHERE id = ?`)
        .bind(input.inventoryItemId)
        .first<any>();
      if (!invItem) throw new Error('现货设备不存在');
      if (invItem.ownership !== 'company' || invItem.custody_status !== 'company' || invItem.quality_status !== 'qualified') {
        throw new Error('该设备不满足可售出库条件 (须公司所有且在库且合格)');
      }

      // 检查是否已被其他活动分配占用
      const existingAlloc = await this.db
        .prepare(`SELECT id FROM supply_allocation WHERE inventory_item_id = ? AND status = 'active'`)
        .bind(input.inventoryItemId)
        .first();
      if (existingAlloc) {
        throw new Error('该设备已被其他合同锁定占用');
      }
    } else if (input.allocationSourceType === 'on_hand_batch') {
      if (!input.inventoryBatchId) throw new Error('必须指定现货批次 ID');
      const batch = await this.db
        .prepare(`SELECT * FROM inventory_batch WHERE id = ?`)
        .bind(input.inventoryBatchId)
        .first<any>();
      if (!batch) throw new Error('现货批次不存在');
      const available = batch.on_hand_quantity - batch.allocated_quantity;
      if (available < input.allocatedQuantity) {
        throw new Error(`批次当前可用余额 ${available} 不足分配 ${input.allocatedQuantity}`);
      }

      // 增加批次 allocated_quantity
      await this.db
        .prepare(`UPDATE inventory_batch SET allocated_quantity = allocated_quantity + ?, updated_at = ? WHERE id = ?`)
        .bind(input.allocatedQuantity, now, input.inventoryBatchId)
        .run();
    } else if (input.allocationSourceType === 'purchase_item') {
      if (!input.purchaseOrderItemId) throw new Error('必须指定采购单明细 ID');
      const poItem = await this.db
        .prepare(
          `SELECT 
            poi.*,
            COALESCE((
              SELECT SUM(allocated_quantity)
              FROM supply_allocation
              WHERE purchase_order_item_id = poi.id AND status = 'active'
            ), 0) AS already_allocated
          FROM purchase_order_item poi
          WHERE poi.id = ?`,
        )
        .bind(input.purchaseOrderItemId)
        .first<any>();

      if (!poItem) throw new Error('采购单明细不存在');
      const remainingUnallocated = poItem.ordered_quantity - poItem.cancelled_quantity - poItem.already_allocated;
      if (remainingUnallocated < input.allocatedQuantity) {
        throw new Error(`该采购明细剩余未分配额度 ${remainingUnallocated} 不足分配 ${input.allocatedQuantity}`);
      }
    }

    const allocRes = await this.db
      .prepare(
        `INSERT INTO supply_allocation (
          contract_item_id, allocation_source_type, inventory_item_id,
          inventory_batch_id, purchase_order_item_id, allocated_quantity,
          status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
        RETURNING id`,
      )
      .bind(
        input.contractItemId,
        input.allocationSourceType,
        input.inventoryItemId ?? null,
        input.inventoryBatchId ?? null,
        input.purchaseOrderItemId ?? null,
        input.allocatedQuantity,
        now,
        now,
      )
      .first<{ id: number }>();

    const allocId = allocRes!.id;

    await this.db
      .prepare(
        `INSERT INTO supply_allocation_event (
          supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
        ) VALUES (?, 'locked', ?, '锁定供应分配', ?, ?)`,
      )
      .bind(allocId, input.allocatedQuantity, actorId, now)
      .run();

    return allocId;
  }

  async releaseSupplyAllocation(
    allocationId: number,
    reason: string,
    actorId: number,
  ): Promise<void> {
    const now = new Date().toISOString();

    const alloc = await this.db
      .prepare(`SELECT * FROM supply_allocation WHERE id = ?`)
      .bind(allocationId)
      .first<any>();

    if (!alloc) throw new Error('分配记录不存在');
    if (alloc.status !== 'active') throw new Error('该分配记录已非有效状态');

    if (alloc.allocation_source_type === 'on_hand_batch' && alloc.inventory_batch_id) {
      await this.db
        .prepare(`UPDATE inventory_batch SET allocated_quantity = MAX(0, allocated_quantity - ?), updated_at = ? WHERE id = ?`)
        .bind(alloc.allocated_quantity, now, alloc.inventory_batch_id)
        .run();
    }

    await this.db
      .prepare(`UPDATE supply_allocation SET status = 'released', updated_at = ? WHERE id = ?`)
      .bind(now, allocationId)
      .run();

    await this.db
      .prepare(
        `INSERT INTO supply_allocation_event (
          supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
        ) VALUES (?, 'released', ?, ?, ?, ?)`,
      )
      .bind(allocationId, alloc.allocated_quantity, reason, actorId, now)
      .run();
  }

  async listAllocations(filters: SupplyAllocationQuery): Promise<any[]> {
    const conditions: string[] = [];
    const params: any[] = [];

    if (filters.contractItemId) {
      conditions.push('sa.contract_item_id = ?');
      params.push(filters.contractItemId);
    }
    if (filters.status) {
      conditions.push('sa.status = ?');
      params.push(filters.status);
    }
    if (filters.allocationSourceType) {
      conditions.push('sa.allocation_source_type = ?');
      params.push(filters.allocationSourceType);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `
      SELECT 
        sa.*,
        c.id AS contract_id,
        c.contract_no,
        c.title AS contract_title,
        ii.serial_no,
        ib.batch_no,
        po.order_no AS purchase_order_no
      FROM supply_allocation sa
      JOIN contract_item ci ON ci.id = sa.contract_item_id
      JOIN contract c ON c.id = ci.contract_id
      LEFT JOIN inventory_item ii ON ii.id = sa.inventory_item_id
      LEFT JOIN inventory_batch ib ON ib.id = sa.inventory_batch_id
      LEFT JOIN purchase_order_item poi ON poi.id = sa.purchase_order_item_id
      LEFT JOIN purchase_order po ON po.id = poi.purchase_order_id
      ${whereClause}
      ORDER BY sa.id DESC`;

    const res = await this.db.prepare(sql).bind(...params).all<any>();
    return res.results ?? [];
  }
}
