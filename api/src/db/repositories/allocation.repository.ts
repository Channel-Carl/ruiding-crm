import {
  calculateContractItemSupplyGap,
  type ContractItemSupplyGapCalculationResult,
  type CreateSupplyAllocationInput,
  type ReassignSupplyAllocationInput,
  type SupplyAllocationQuery,
  type VerifyFulfillmentBaselineInput,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';

const ALLOCATION_GUARD_FAILURE = /NOT NULL constraint failed: supply_allocation\.contract_item_id/i;
const ALLOCATION_EVENT_GUARD_FAILURE =
  /NOT NULL constraint failed: supply_allocation_event\.supply_allocation_id/i;

function isAllocationGuardFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return ALLOCATION_GUARD_FAILURE.test(message) || ALLOCATION_EVENT_GUARD_FAILURE.test(message);
}

const NET_DELIVERED_QUANTITY_SQL = `
  MAX(0,
    COALESCE((
      SELECT SUM(di.quantity)
      FROM delivery_item di
      JOIN delivery_order delivery ON delivery.id = di.delivery_order_id
      WHERE di.contract_item_id = ci.id
        AND delivery.status IN ('shipped', 'delivered')
        AND delivery.archived_at IS NULL
    ), 0)
    - COALESCE((
      SELECT SUM(sri.quantity)
      FROM sales_return_item sri
      JOIN sales_return sr ON sr.id = sri.sales_return_id
      JOIN delivery_item returned_di ON returned_di.id = sri.delivery_item_id
      WHERE returned_di.contract_item_id = ci.id
        AND sr.status IN ('received', 'inspected', 'completed')
        AND sr.action_after_inspection = 'refulfill'
    ), 0)
  )`;

const ACTIVE_ALLOCATED_QUANTITY_SQL = `
  COALESCE((
    SELECT SUM(active_allocation.allocated_quantity)
    FROM supply_allocation active_allocation
    WHERE active_allocation.contract_item_id = ci.id
      AND active_allocation.status = 'active'
  ), 0)`;

const CONTRACT_GAP_GUARD_SQL = `
  EXISTS (
    SELECT 1
    FROM contract_item ci
    JOIN contract c ON c.id = ci.contract_id
    JOIN product p ON p.id = ci.product_id
    JOIN contract_item_fulfillment_baseline baseline ON baseline.contract_item_id = ci.id
    WHERE ci.id = ?
      AND c.status IN ('signed', 'performing')
      AND c.archived_at IS NULL
      AND p.is_active = 1
      AND p.inventory_mode IN ('serial', 'batch')
      AND ci.quantity - baseline.historical_fulfilled_quantity
          - ${NET_DELIVERED_QUANTITY_SQL}
          - ${ACTIVE_ALLOCATED_QUANTITY_SQL} >= ?
  )`;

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

  async getContractItemSupplyOverview(
    contractItemId: number,
  ): Promise<ContractItemSupplyDetail | null> {
    const item = await this.db
      .prepare(
        `SELECT 
          ci.*,
          p.id AS actual_product_id,
          p.is_active AS product_is_active,
          p.inventory_mode AS product_inventory_mode,
          c.status AS contract_status,
          c.archived_at AS contract_archived_at
        FROM contract_item ci
        JOIN contract c ON c.id = ci.contract_id
        LEFT JOIN product p ON p.id = ci.product_id
        WHERE ci.id = ?`,
      )
      .bind(contractItemId)
      .first<any>();

    if (!item) return null;

    const hasConfiguredProduct = Boolean(
      item.actual_product_id &&
      item.product_is_active &&
      (item.product_inventory_mode === 'serial' || item.product_inventory_mode === 'batch'),
    );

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

    const delivered = await this.db
      .prepare(
        `SELECT ${NET_DELIVERED_QUANTITY_SQL} AS delivered_quantity
         FROM contract_item ci
         WHERE ci.id = ?`,
      )
      .bind(contractItemId)
      .first<{ delivered_quantity: number }>();

    let activeOnHandAllocated = 0;
    let activePurchaseAllocated = 0;

    for (const a of activeAllocations) {
      if (
        a.allocation_source_type === 'on_hand_item' ||
        a.allocation_source_type === 'on_hand_batch'
      ) {
        activeOnHandAllocated += a.allocated_quantity;
      } else if (a.allocation_source_type === 'purchase_item') {
        activePurchaseAllocated += a.allocated_quantity;
      }
    }

    const gapCalc = calculateContractItemSupplyGap({
      contractQuantity: item.quantity,
      baselineFulfilledQuantity: baseline ? baseline.historical_fulfilled_quantity : null,
      deliveredQuantity: delivered?.delivered_quantity ?? 0,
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

  async getActiveContractSupplyOverview(): Promise<ContractItemSupplyDetail[]> {
    const items = await this.db
      .prepare(
        `SELECT ci.id
         FROM contract_item ci
         JOIN contract c ON c.id = ci.contract_id
         WHERE c.status IN ('signed', 'performing')
           AND c.archived_at IS NULL
         ORDER BY ci.id ASC`,
      )
      .all<{ id: number }>();

    const results: ContractItemSupplyDetail[] = [];
    for (const item of items.results ?? []) {
      const overview = await this.getContractItemSupplyOverview(item.id);
      if (overview) results.push(overview);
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
      throw new Error(
        `历史履约数量 ${input.historicalFulfilledQuantity} 不能超出合同明细数量 ${item.quantity}`,
      );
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
    if (!overview) throw new AppError('NOT_FOUND', '合同明细不存在');

    if (!overview.hasConfiguredProduct) {
      throw new AppError(
        'PRODUCT_SUPPLY_UNCONFIGURED',
        '该合同明细关联的产品未配置、已停用或不管理库存，不可锁定供应',
      );
    }

    if (overview.baselineStatus !== 'verified') {
      throw new AppError(
        'SUPPLY_ALLOCATION_CONFLICT',
        '历史履约基线尚未核对，系统拒绝分配供应（防止超额采购或交付）',
      );
    }

    if (overview.openGapQuantity === null || overview.openGapQuantity < input.allocatedQuantity) {
      throw new AppError(
        'SUPPLY_ALLOCATION_EXCEEDED',
        `分配数量 ${input.allocatedQuantity} 超出未落实供应缺口 ${overview.openGapQuantity ?? 0}`,
      );
    }

    const contractItem = await this.db
      .prepare(
        `SELECT ci.product_id, p.inventory_mode, c.status AS contract_status,
                c.archived_at AS contract_archived_at
         FROM contract_item ci
         JOIN contract c ON c.id = ci.contract_id
         JOIN product p ON p.id = ci.product_id
         WHERE ci.id = ?`,
      )
      .bind(input.contractItemId)
      .first<{
        product_id: number;
        inventory_mode: string;
        contract_status: string;
        contract_archived_at: string | null;
      }>();
    if (
      !contractItem ||
      contractItem.contract_archived_at ||
      !['signed', 'performing'].includes(contractItem.contract_status)
    ) {
      throw new AppError(
        'SUPPLY_ALLOCATION_CONFLICT',
        '只有未归档的已签署或执行中合同才能锁定供应',
      );
    }

    let statements: D1PreparedStatement[];
    let allocationResultIndex = 0;

    if (input.allocationSourceType === 'on_hand_item') {
      if (!input.inventoryItemId) throw new AppError('VALIDATION_ERROR', '必须指定现货设备 ID');
      if (input.allocatedQuantity !== 1)
        throw new AppError('VALIDATION_ERROR', '序列号设备单台分配数量必须为 1');
      if (contractItem.inventory_mode !== 'serial') {
        throw new AppError('SUPPLY_ALLOCATION_CONFLICT', '只有序列号管理产品可按单台实物分配');
      }

      const invItem = await this.db
        .prepare(`SELECT * FROM inventory_item WHERE id = ?`)
        .bind(input.inventoryItemId)
        .first<any>();
      if (!invItem) throw new AppError('NOT_FOUND', '现货设备不存在');
      if (invItem.product_id !== contractItem.product_id) {
        throw new AppError('INVENTORY_ITEM_UNAVAILABLE', '现货设备与合同明细产品不一致');
      }
      if (
        invItem.archived_at ||
        invItem.ownership !== 'company' ||
        invItem.custody_status !== 'company' ||
        invItem.intended_use !== 'sale' ||
        invItem.quality_status !== 'qualified'
      ) {
        throw new AppError(
          'INVENTORY_ITEM_UNAVAILABLE',
          '该设备不满足可售出库条件（须未归档、公司所有、公司保管、待售且质检合格）',
        );
      }

      const insert = this.db
        .prepare(
          `INSERT INTO supply_allocation (
             contract_item_id, allocation_source_type, inventory_item_id,
             inventory_batch_id, purchase_order_item_id, allocated_quantity,
             status, created_at, updated_at
           )
           SELECT CASE WHEN
             ${CONTRACT_GAP_GUARD_SQL}
             AND EXISTS (
               SELECT 1
               FROM inventory_item ii
               JOIN contract_item source_ci ON source_ci.id = ?
               JOIN product source_product ON source_product.id = source_ci.product_id
               WHERE ii.id = ?
                 AND ii.product_id = source_ci.product_id
                 AND source_product.inventory_mode = 'serial'
                 AND ii.archived_at IS NULL
                 AND ii.ownership = 'company'
                 AND ii.custody_status = 'company'
                 AND ii.intended_use = 'sale'
                 AND ii.quality_status = 'qualified'
                 AND NOT EXISTS (
                   SELECT 1 FROM supply_allocation used
                   WHERE used.inventory_item_id = ii.id AND used.status = 'active'
                 )
             )
             THEN ? ELSE NULL END,
             'on_hand_item', ?, NULL, NULL, ?, 'active', ?, ?
           RETURNING id`,
        )
        .bind(
          input.contractItemId,
          input.allocatedQuantity,
          input.contractItemId,
          input.inventoryItemId,
          input.contractItemId,
          input.inventoryItemId,
          input.allocatedQuantity,
          now,
          now,
        );
      statements = [
        insert,
        this.allocationEventForLastInsert(input.allocatedQuantity, actorId, now),
      ];
    } else if (input.allocationSourceType === 'on_hand_batch') {
      if (!input.inventoryBatchId) throw new AppError('VALIDATION_ERROR', '必须指定现货批次 ID');
      if (contractItem.inventory_mode !== 'batch') {
        throw new AppError('SUPPLY_ALLOCATION_CONFLICT', '只有批次管理产品可按数量批次分配');
      }
      const batch = await this.db
        .prepare(`SELECT * FROM inventory_batch WHERE id = ?`)
        .bind(input.inventoryBatchId)
        .first<any>();
      if (!batch) throw new AppError('NOT_FOUND', '现货批次不存在');
      if (batch.product_id !== contractItem.product_id) {
        throw new AppError('INVENTORY_ITEM_UNAVAILABLE', '现货批次与合同明细产品不一致');
      }
      if (
        batch.ownership !== 'company' ||
        batch.custody_status !== 'company' ||
        batch.intended_use !== 'sale' ||
        batch.quality_status !== 'qualified'
      ) {
        throw new AppError(
          'INVENTORY_ITEM_UNAVAILABLE',
          '该批次不满足可售出库条件（须公司所有、公司保管、待售且质检合格）',
        );
      }
      const available = batch.on_hand_quantity - batch.allocated_quantity;
      if (available < input.allocatedQuantity) {
        throw new AppError(
          'INSUFFICIENT_INVENTORY',
          `批次当前可用余额 ${available} 不足分配 ${input.allocatedQuantity}`,
        );
      }

      const reserveBatch = this.db
        .prepare(
          `UPDATE inventory_batch
           SET allocated_quantity = allocated_quantity + ?,
               row_version = row_version + 1,
               updated_at = ?
           WHERE id = ?
             AND product_id = ?
             AND ownership = 'company'
             AND custody_status = 'company'
             AND intended_use = 'sale'
             AND quality_status = 'qualified'
             AND on_hand_quantity - allocated_quantity >= ?
             AND ${CONTRACT_GAP_GUARD_SQL}`,
        )
        .bind(
          input.allocatedQuantity,
          now,
          input.inventoryBatchId,
          contractItem.product_id,
          input.allocatedQuantity,
          input.contractItemId,
          input.allocatedQuantity,
        );
      const insert = this.db
        .prepare(
          `INSERT INTO supply_allocation (
             contract_item_id, allocation_source_type, inventory_item_id,
             inventory_batch_id, purchase_order_item_id, allocated_quantity,
             status, created_at, updated_at
           ) VALUES (
             CASE WHEN changes() = 1 THEN ? ELSE NULL END,
             'on_hand_batch', NULL, ?, NULL, ?, 'active', ?, ?
           ) RETURNING id`,
        )
        .bind(input.contractItemId, input.inventoryBatchId, input.allocatedQuantity, now, now);
      statements = [
        reserveBatch,
        insert,
        this.allocationEventForLastInsert(input.allocatedQuantity, actorId, now),
      ];
      allocationResultIndex = 1;
    } else if (input.allocationSourceType === 'purchase_item') {
      if (!input.purchaseOrderItemId)
        throw new AppError('VALIDATION_ERROR', '必须指定采购单明细 ID');
      const poItem = await this.db
        .prepare(
          `SELECT 
            poi.*,
            po.status AS purchase_order_status,
            po.archived_at AS purchase_order_archived_at,
            COALESCE((
              SELECT SUM(gri.quantity)
              FROM goods_receipt_item gri
              JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id
              WHERE gri.purchase_order_item_id = poi.id AND gr.status = 'confirmed'
            ), 0) AS received_quantity,
            COALESCE((
              SELECT SUM(allocated_quantity)
              FROM supply_allocation
              WHERE purchase_order_item_id = poi.id AND status = 'active'
            ), 0) AS already_allocated
          FROM purchase_order_item poi
          JOIN purchase_order po ON po.id = poi.purchase_order_id
          WHERE poi.id = ?`,
        )
        .bind(input.purchaseOrderItemId)
        .first<any>();

      if (!poItem) throw new AppError('NOT_FOUND', '采购单明细不存在');
      if (poItem.product_id !== contractItem.product_id) {
        throw new AppError('SUPPLY_ALLOCATION_CONFLICT', '采购明细与合同明细产品不一致');
      }
      if (poItem.purchase_order_archived_at || poItem.purchase_order_status !== 'ordered') {
        throw new AppError(
          'SUPPLY_ALLOCATION_CONFLICT',
          '只有未归档且已正式下单的采购明细可作为在途供应',
        );
      }
      const remainingUnallocated =
        poItem.ordered_quantity -
        poItem.cancelled_quantity -
        poItem.received_quantity -
        poItem.already_allocated;
      if (remainingUnallocated < input.allocatedQuantity) {
        throw new AppError(
          'SUPPLY_ALLOCATION_EXCEEDED',
          `该采购明细剩余未分配额度 ${remainingUnallocated} 不足分配 ${input.allocatedQuantity}`,
        );
      }

      const insert = this.db
        .prepare(
          `INSERT INTO supply_allocation (
             contract_item_id, allocation_source_type, inventory_item_id,
             inventory_batch_id, purchase_order_item_id, allocated_quantity,
             status, created_at, updated_at
           )
           SELECT CASE WHEN
             ${CONTRACT_GAP_GUARD_SQL}
             AND EXISTS (
               SELECT 1
               FROM purchase_order_item poi
               JOIN purchase_order po ON po.id = poi.purchase_order_id
               JOIN contract_item source_ci ON source_ci.id = ?
               WHERE poi.id = ?
                 AND poi.product_id = source_ci.product_id
                 AND po.status = 'ordered'
                 AND po.archived_at IS NULL
                 AND poi.ordered_quantity - poi.cancelled_quantity
                     - COALESCE((
                       SELECT SUM(gri.quantity)
                       FROM goods_receipt_item gri
                       JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id
                       WHERE gri.purchase_order_item_id = poi.id AND gr.status = 'confirmed'
                     ), 0)
                     - COALESCE((
                       SELECT SUM(used.allocated_quantity)
                       FROM supply_allocation used
                       WHERE used.purchase_order_item_id = poi.id AND used.status = 'active'
                     ), 0) >= ?
             )
             THEN ? ELSE NULL END,
             'purchase_item', NULL, NULL, ?, ?, 'active', ?, ?
           RETURNING id`,
        )
        .bind(
          input.contractItemId,
          input.allocatedQuantity,
          input.contractItemId,
          input.purchaseOrderItemId,
          input.allocatedQuantity,
          input.contractItemId,
          input.purchaseOrderItemId,
          input.allocatedQuantity,
          now,
          now,
        );
      statements = [
        insert,
        this.allocationEventForLastInsert(input.allocatedQuantity, actorId, now),
      ];
    } else {
      throw new AppError('VALIDATION_ERROR', '不支持的供应来源类型');
    }

    try {
      const results = await this.db.batch(statements);
      const row = results[allocationResultIndex]?.results?.[0] as { id?: number } | undefined;
      if (!row?.id) {
        throw new AppError('INTERNAL_ERROR', '供应分配创建失败，请稍后重试');
      }
      return row.id;
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (isAllocationGuardFailure(error)) {
        throw new AppError(
          'SUPPLY_ALLOCATION_CONFLICT',
          '供应余量或合同缺口已被其他操作占用，请刷新后重试',
        );
      }
      throw error;
    }
  }

  private allocationEventForLastInsert(quantity: number, actorId: number, now: string) {
    return this.db
      .prepare(
        `INSERT INTO supply_allocation_event (
           supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
         ) VALUES (last_insert_rowid(), 'locked', ?, '锁定供应分配', ?, ?)`,
      )
      .bind(quantity, actorId, now);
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

    if (!alloc) throw new AppError('NOT_FOUND', '分配记录不存在');
    if (alloc.status !== 'active')
      throw new AppError('SUPPLY_ALLOCATION_CONFLICT', '该分配记录已非有效状态');

    let statements: D1PreparedStatement[];
    if (alloc.allocation_source_type === 'on_hand_batch' && alloc.inventory_batch_id) {
      statements = [
        this.db
          .prepare(
            `UPDATE inventory_batch
             SET allocated_quantity = allocated_quantity - ?,
                 row_version = row_version + 1,
                 updated_at = ?
             WHERE id = ?
               AND allocated_quantity >= ?
               AND EXISTS (
                 SELECT 1 FROM supply_allocation active
                 WHERE active.id = ? AND active.status = 'active'
               )`,
          )
          .bind(
            alloc.allocated_quantity,
            now,
            alloc.inventory_batch_id,
            alloc.allocated_quantity,
            allocationId,
          ),
        this.db
          .prepare(
            `UPDATE supply_allocation
             SET status = 'released', updated_at = ?
             WHERE id = ? AND status = 'active' AND changes() = 1`,
          )
          .bind(now, allocationId),
        this.db
          .prepare(
            `INSERT INTO supply_allocation_event (
               supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
             ) VALUES (
               CASE WHEN changes() = 1 THEN ? ELSE NULL END,
               'released', ?, ?, ?, ?
             )`,
          )
          .bind(allocationId, alloc.allocated_quantity, reason, actorId, now),
      ];
    } else {
      statements = [
        this.db
          .prepare(
            `UPDATE supply_allocation SET status = 'released', updated_at = ? WHERE id = ? AND status = 'active'`,
          )
          .bind(now, allocationId),
        this.db
          .prepare(
            `INSERT INTO supply_allocation_event (
               supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
             ) VALUES (
               CASE WHEN changes() = 1 THEN ? ELSE NULL END,
               'released', ?, ?, ?, ?
             )`,
          )
          .bind(allocationId, alloc.allocated_quantity, reason, actorId, now),
      ];
    }

    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isAllocationGuardFailure(error)) {
        throw new AppError(
          'SUPPLY_ALLOCATION_CONFLICT',
          '占用数量与批次账面余额不一致，已拒绝释放，请先核对库存流水',
        );
      }
      throw error;
    }
  }

  async reassignSupplyAllocation(
    allocationId: number,
    input: ReassignSupplyAllocationInput,
    actorId: number,
  ): Promise<void> {
    const allocation = await this.db
      .prepare(
        `SELECT sa.status, sa.contract_item_id, sa.allocated_quantity,
                source_ci.product_id AS source_product_id,
                target_ci.product_id AS target_product_id
         FROM supply_allocation sa
         JOIN contract_item source_ci ON source_ci.id = sa.contract_item_id
         LEFT JOIN contract_item target_ci ON target_ci.id = ?
         WHERE sa.id = ?`,
      )
      .bind(input.targetContractItemId, allocationId)
      .first<{
        status: string;
        contract_item_id: number;
        allocated_quantity: number;
        source_product_id: number | null;
        target_product_id: number | null;
      }>();
    if (!allocation) throw new AppError('NOT_FOUND', '分配记录不存在');
    if (allocation.status !== 'active') {
      throw new AppError('SUPPLY_ALLOCATION_CONFLICT', '只有有效分配可以重分配');
    }
    if (allocation.contract_item_id === input.targetContractItemId) {
      throw new AppError('VALIDATION_ERROR', '目标合同明细不能与当前合同明细相同');
    }
    if (!allocation.target_product_id || allocation.source_product_id !== allocation.target_product_id) {
      throw new AppError('VALIDATION_ERROR', '供应分配只能调拨到相同产品的合同明细');
    }

    const now = new Date().toISOString();
    const statements = [
      this.db
        .prepare(
          `UPDATE supply_allocation
           SET contract_item_id = CASE WHEN
             ${CONTRACT_GAP_GUARD_SQL}
             AND EXISTS (
               SELECT 1
               FROM contract_item source_ci
               JOIN contract_item target_ci ON target_ci.id = ?
               WHERE source_ci.id = supply_allocation.contract_item_id
                 AND source_ci.product_id = target_ci.product_id
             )
             THEN ? ELSE NULL END,
             updated_at = ?
           WHERE id = ? AND status = 'active'`,
        )
        .bind(
          input.targetContractItemId,
          allocation.allocated_quantity,
          input.targetContractItemId,
          input.targetContractItemId,
          now,
          allocationId,
        ),
      this.db
        .prepare(
          `INSERT INTO supply_allocation_event (
             supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
           ) VALUES (
             CASE WHEN changes() = 1 THEN ? ELSE NULL END,
             'reassigned', ?, ?, ?, ?
           )`,
        )
        .bind(allocationId, allocation.allocated_quantity, input.reason, actorId, now),
    ];
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isAllocationGuardFailure(error)) {
        throw new AppError(
          'SUPPLY_ALLOCATION_CONFLICT',
          '目标合同缺口或分配状态已变化，请刷新后重试',
        );
      }
      throw error;
    }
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

    const res = await this.db
      .prepare(sql)
      .bind(...params)
      .all<any>();
    return res.results ?? [];
  }
}
