import { AppError } from './errors';
import {
  auditStatement,
  guardedAuditStatement,
  auditObjectSql,
} from '../db/transaction/audit-and-settings';
import { CONTRACT_ITEM_REMAINING_QTY_SQL } from './delivery-sql';
import { batchFifoGuards, loadBatchFifoStock } from './batch-fifo';
import { runGuardedBatch } from '../db/transaction/guarded-batch';

export type AllocationAuditContext = {
  accountId: number | null;
  requestId: string;
  ipHash: string | null;
  causedByOperationId: string;
};

export interface LockResult {
  lockedItemsCount: number;
  lockedBatchesCount: number;
}

/**
 * 针对指定合同，按照先进先出（FIFO）原则自动锁定在库合格现货。
 * - 序列号实物（serial）：严禁系统自动锁库，严格由人工在合同产品明细中选定具体序列号保存后锁定；
 * - 数量批次（batch）：按实际入库日期升序，同日按批次 ID 稳定排序，锁定可用余额。
 * 现货不足时不抛错，最大限度锁定当前已有现货。
 */
export interface ContractStockTarget {
  seqNo: number;
  productId: number;
  remainingQuantity: number;
  activeLockedQuantity: number;
}

export async function contractStockTargets(
  db: D1Database,
  contractId: number,
): Promise<ContractStockTarget[]> {
  const rows = await db
    .prepare(
      `SELECT ci.seq_no AS seqNo,ci.product_id AS productId,(${CONTRACT_ITEM_REMAINING_QTY_SQL}) AS remainingQuantity,COALESCE((SELECT SUM(allocated_quantity) FROM supply_allocation WHERE contract_item_id=ci.id AND status='active'),0) AS activeLockedQuantity FROM contract_item ci JOIN product p ON p.id=ci.product_id WHERE ci.contract_id=? AND p.inventory_mode='batch' ORDER BY ci.seq_no,ci.id`,
    )
    .bind(contractId)
    .all<ContractStockTarget>();
  return rows.results;
}

/** Prepare once; FIFO pool guards and every allocation execute in the caller's consuming transaction. */
export async function stockLockStatements(
  db: D1Database,
  contractId: number,
  targets: ContractStockTarget[],
  releasedContractItemIds: readonly number[],
  restoredBatches: readonly { batchId: number; quantity: number }[],
  now: string,
  context: AllocationAuditContext,
) {
  const statements: D1PreparedStatement[] = [];
  const poolGuards: D1PreparedStatement[] = [];
  const stocks = new Map<
    number,
    { stock: Awaited<ReturnType<typeof loadBatchFifoStock>>; free: Map<number, number> }
  >();
  let lockedBatchesCount = 0;
  const provenance = {
    accountId: context.accountId,
    requestId: context.requestId,
    ipHash: context.ipHash,
    createdAt: now,
  };
  for (const item of targets) {
    let needed = Math.max(0, item.remainingQuantity - item.activeLockedQuantity);
    if (needed === 0) continue;
    let entry = stocks.get(item.productId);
    if (!entry) {
      const stock = await loadBatchFifoStock(db, item.productId);
      // These old line identities are released earlier in this same replacement transaction.
      const releases = stock.allocations.filter((allocation) =>
        releasedContractItemIds.includes(allocation.contract_item_id),
      );
      for (const batch of stock.batches) {
        const released = releases
          .filter((allocation) => allocation.inventory_batch_id === batch.id)
          .reduce((sum, allocation) => sum + allocation.allocated_quantity, 0);
        if (released > 0) {
          batch.allocated_quantity -= released;
          batch.row_version += 1;
        }
      }
      for (const restored of restoredBatches) {
        const batch = stock.batches.find((row) => row.id === restored.batchId);
        if (batch) {
          batch.on_hand_quantity += restored.quantity;
          batch.row_version += 1;
        }
      }
      stock.allocations = stock.allocations.filter(
        (allocation) => !releasedContractItemIds.includes(allocation.contract_item_id),
      );
      entry = {
        stock,
        free: new Map(
          stock.batches.map((batch) => [
            batch.id,
            batch.on_hand_quantity - batch.allocated_quantity,
          ]),
        ),
      };
      stocks.set(item.productId, entry);
      const pool = batchFifoGuards(stock);
      const guard = guardedAuditStatement({
        ...provenance,
        action: 'inventory.batch_auto_lock',
        entityType: 'contract',
        entityId: contractId,
        after: { productId: item.productId, order: 'inbound_date' },
        metadata: { causedByOperationId: context.causedByOperationId },
        guards: [],
        requireCondition: { sql: pool.conditions.join(' AND '), params: pool.params },
      });
      poolGuards.push(db.prepare(guard.sql).bind(...guard.params));
    }
    const takes: Array<{ batchId: number; quantity: number }> = [];
    for (const batch of entry.stock.batches) {
      const quantity = Math.min(needed, entry.free.get(batch.id)!);
      if (quantity === 0) continue;
      takes.push({ batchId: batch.id, quantity });
      entry.free.set(batch.id, entry.free.get(batch.id)! - quantity);
      needed -= quantity;
      if (needed === 0) break;
    }
    if (takes.length === 0) continue;
    const quantity = takes.reduce((sum, take) => sum + take.quantity, 0);
    lockedBatchesCount += quantity;
    const operationId = crypto.randomUUID();
    const audit = guardedAuditStatement({
      ...provenance,
      action: 'inventory.batch_auto_allocated',
      entityType: 'contract',
      entityId: contractId,
      after: auditObjectSql({
        contractItemId: { sql: 'ci.id' },
        order: { sql: "'inbound_date'" },
        allocatedQuantity: { sql: '?', params: [quantity] },
      }),
      metadata: { operationId, causedByOperationId: context.causedByOperationId },
      guards: [],
      requireCondition: {
        sql: `ci.id IS NOT NULL AND ci.product_id=? AND EXISTS(SELECT 1 FROM product WHERE id=ci.product_id AND inventory_mode='batch') AND (${CONTRACT_ITEM_REMAINING_QTY_SQL})>=? AND (SELECT COALESCE(SUM(allocated_quantity),0) FROM supply_allocation WHERE contract_item_id=ci.id AND status='active')=?`,
        params: [item.productId, item.activeLockedQuantity + quantity, item.activeLockedQuantity],
      },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN contract_item ci ON ci.contract_id=? AND ci.seq_no=?',
        params: [contractId, item.seqNo],
      },
    });
    statements.push(db.prepare(audit.sql).bind(...audit.params));
    for (const take of takes) {
      const batchAudit = auditStatement({
        ...provenance,
        action: 'inventory_batch.allocate',
        entityType: 'inventory_batch',
        entityId: take.batchId,
        before: auditObjectSql({
          allocatedQuantity: { sql: 'b.allocated_quantity' },
          rowVersion: { sql: 'b.row_version' },
          updatedAt: { sql: 'b.updated_at' },
        }),
        after: auditObjectSql({
          allocatedQuantity: { sql: 'b.allocated_quantity+?', params: [take.quantity] },
          rowVersion: { sql: 'b.row_version+1' },
          updatedAt: { sql: '?', params: [now] },
        }),
        metadata: { causedByOperationId: operationId },
        rowSource: { sql: 'FROM inventory_batch b WHERE b.id=?', params: [take.batchId] },
      });
      const allocationAudit = auditStatement({
        ...provenance,
        action: 'supply_allocation.create',
        entityType: 'supply_allocation',
        entityId: { sql: 'sa.id', params: [] },
        after: auditObjectSql({
          id: { sql: 'sa.id' },
          contractId: { sql: '?', params: [contractId] },
          contractItemId: { sql: 'sa.contract_item_id' },
          inventoryBatchId: { sql: 'sa.inventory_batch_id' },
          allocatedQuantity: { sql: 'sa.allocated_quantity' },
          status: { sql: 'sa.status' },
          createdAt: { sql: 'sa.created_at' },
          updatedAt: { sql: 'sa.updated_at' },
        }),
        metadata: { causedByOperationId: operationId },
        rowSource: {
          sql: 'FROM supply_allocation sa WHERE sa.id=last_insert_rowid() AND changes()=1',
          params: [],
        },
      });
      statements.push(
        db.prepare(batchAudit.sql).bind(...batchAudit.params),
        db
          .prepare(
            'UPDATE inventory_batch SET allocated_quantity=allocated_quantity+?,row_version=row_version+1,updated_at=? WHERE id=?',
          )
          .bind(take.quantity, now, take.batchId),
        db
          .prepare(
            `INSERT INTO supply_allocation(contract_item_id,allocation_source_type,inventory_batch_id,allocated_quantity,status,created_at,updated_at) SELECT ci.id,'on_hand_batch',?,?,'active',?,? FROM contract_item ci WHERE ci.contract_id=? AND ci.seq_no=?`,
          )
          .bind(take.batchId, take.quantity, now, now, contractId, item.seqNo),
        db.prepare(allocationAudit.sql).bind(...allocationAudit.params),
      );
    }
  }
  // No stock change means no success business action or pool audit.
  return {
    statements: statements.length ? [...poolGuards, ...statements] : [],
    result: { lockedItemsCount: 0, lockedBatchesCount },
  };
}

export async function autoLockStockForContract(
  db: D1Database,
  contractId: number,
  now: string,
  context: AllocationAuditContext,
): Promise<LockResult> {
  const prepared = await stockLockStatements(
    db,
    contractId,
    await contractStockTargets(db, contractId),
    [],
    [],
    now,
    context,
  );
  if (prepared.statements.length)
    await runGuardedBatch(db, prepared.statements, 'FIFO 锁库条件已变化，请刷新后重试');
  return prepared.result;
}

/**
 * 当期初建账确认或采购收货完成使批次库存增加时，
 * 自动为所有等待履约该产品的生效合同（按合同创建先后顺序）补充分配批次锁定。
 */
export async function autoLockBatchForPendingContracts(
  db: D1Database,
  productId: number,
  now: string,
  context: AllocationAuditContext,
): Promise<number> {
  const completed = await db
    .prepare(
      `SELECT after_json FROM audit_log WHERE entity_type='product' AND entity_id=? AND action='inventory.auto_lock_completed' AND json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1 AND json_extract(after_json,'$._audit.causedByOperationId')=? LIMIT 1`,
    )
    .bind(productId, context.causedByOperationId)
    .first<{ after_json: string }>();
  if (completed)
    return (JSON.parse(completed.after_json) as { allocatedQuantity: number }).allocatedQuantity;
  const phaseId = crypto.randomUUID();
  const phase = async (
    action: string,
    after: Record<string, unknown>,
    outcome: 'success' | 'failed',
  ) => {
    const audit = auditStatement({
      accountId: context.accountId,
      action,
      entityType: 'product',
      entityId: productId,
      after,
      requestId: context.requestId,
      ipHash: context.ipHash,
      createdAt: now,
      metadata: {
        operationId: action === 'inventory.auto_lock_started' ? phaseId : undefined,
        causedByOperationId: context.causedByOperationId,
        sourceOperationId: action === 'inventory.auto_lock_started' ? undefined : phaseId,
        outcome,
      },
    });
    await db
      .prepare(audit.sql)
      .bind(...audit.params)
      .run();
  };
  await phase('inventory.auto_lock_started', { productId, status: 'running' }, 'success');
  let totalLocked = 0;
  try {
    const pendingContracts = await db
      .prepare(
        `SELECT DISTINCT c.id AS contract_id
       FROM contract_item ci
       JOIN contract c ON c.id = ci.contract_id
       JOIN product p ON p.id = ci.product_id
       WHERE ci.product_id = ?
         AND p.inventory_mode = 'batch'
         AND c.status IN ('signed', 'performing')
         AND c.archived_at IS NULL
         AND (${CONTRACT_ITEM_REMAINING_QTY_SQL}) > COALESCE((
           SELECT SUM(sa.allocated_quantity)
           FROM supply_allocation sa
           WHERE sa.contract_item_id = ci.id AND sa.status = 'active'
         ), 0)
       ORDER BY c.id ASC`,
      )
      .bind(productId)
      .all<{ contract_id: number }>();

    for (const row of pendingContracts.results ?? []) {
      const res = await autoLockStockForContract(db, row.contract_id, now, {
        ...context,
        causedByOperationId: phaseId,
      });
      totalLocked += res.lockedBatchesCount;
    }
    await phase(
      'inventory.auto_lock_completed',
      { productId, status: 'completed', allocatedQuantity: totalLocked },
      'success',
    );
    return totalLocked;
  } catch (error) {
    try {
      await phase(
        'inventory.auto_lock_failed',
        {
          productId,
          status: 'failed',
          allocatedQuantity: totalLocked,
          errorCode: error instanceof AppError ? error.code : 'INTERNAL_ERROR',
        },
        'failed',
      );
    } catch (auditError) {
      throw new AggregateError([error, auditError], '自动分配阶段失败，且结果记录失败');
    }
    throw Object.assign(
      new AppError(
        'INTERNAL_ERROR',
        '入库已经提交，后续自动分配未完成。请用同一入库请求重试，系统会接续分配，不会重复入库。',
      ),
      { cause: error },
    );
  }
}

/**
 * 释放合同项下所有活动的锁定库存，并将数量批次的 allocated_quantity 扣减回退。
 * @param deleteAllocations 如果为 true，则物理删除 supply_allocation 记录（用于删除/替换 contract_item 前避开外键约束拦截）
 */
export function releaseStockStatements(
  db: D1Database,
  contractId: number,
  now: string,
  context: AllocationAuditContext,
  deleteAllocations = false,
  allocationIds?: readonly number[],
): D1PreparedStatement[] {
  const source = {
    accountId: context.accountId,
    requestId: context.requestId,
    ipHash: context.ipHash,
    createdAt: now,
    metadata: { causedByOperationId: context.causedByOperationId },
  };
  const allocationsWhere =
    "sa.status='active' AND sa.contract_item_id IN(SELECT id FROM contract_item WHERE contract_id=?)" +
    (allocationIds ? ' AND sa.id IN(SELECT value FROM json_each(?))' : '');
  const allocationParams: unknown[] = [
    contractId,
    ...(allocationIds ? [JSON.stringify(allocationIds)] : []),
  ];
  const fields = {
    id: 'id',
    contractItemId: 'contract_item_id',
    allocationSourceType: 'allocation_source_type',
    inventoryItemId: 'inventory_item_id',
    inventoryBatchId: 'inventory_batch_id',
    purchaseOrderItemId: 'purchase_order_item_id',
    allocatedQuantity: 'allocated_quantity',
    status: 'status',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  };
  const snapshot = (overrides: Record<string, { sql: string; params?: unknown[] }> = {}) =>
    auditObjectSql({
      ...Object.fromEntries(
        Object.entries(fields).map(([key, column]) => [key, { sql: `sa.${column}` }]),
      ),
      ...overrides,
    });
  const releases = `SELECT sa.inventory_batch_id AS batch_id,SUM(sa.allocated_quantity) AS quantity FROM supply_allocation sa WHERE ${allocationsWhere} AND sa.allocation_source_type='on_hand_batch' GROUP BY sa.inventory_batch_id`;
  const batchAudit = guardedAuditStatement({
    ...source,
    action: 'inventory_batch.release',
    entityType: 'inventory_batch',
    entityId: { sql: 'b.id', params: [] },
    before: auditObjectSql({
      allocatedQuantity: { sql: 'b.allocated_quantity' },
      rowVersion: { sql: 'b.row_version' },
      updatedAt: { sql: 'b.updated_at' },
    }),
    after: auditObjectSql({
      allocatedQuantity: { sql: 'b.allocated_quantity-released.quantity' },
      rowVersion: { sql: 'b.row_version+1' },
      updatedAt: { sql: '?', params: [now] },
    }),
    guards: [],
    requireCondition: {
      sql: 'b.id IS NOT NULL AND b.allocated_quantity>=released.quantity',
      params: [],
    },
    rowSource: {
      sql: `FROM (${releases}) released LEFT JOIN inventory_batch b ON b.id=released.batch_id`,
      params: allocationParams,
    },
  });
  const allocationAudit = auditStatement({
    ...source,
    action: deleteAllocations ? 'supply_allocation.remove' : 'supply_allocation.released',
    entityType: 'supply_allocation',
    entityId: { sql: 'sa.id', params: [] },
    before: snapshot(),
    after: deleteAllocations
      ? { removed: true }
      : snapshot({ status: { sql: "'released'" }, updatedAt: { sql: '?', params: [now] } }),
    rowSource: {
      sql: `FROM supply_allocation sa WHERE ${allocationsWhere}`,
      params: allocationParams,
    },
  });
  const statements = [
    db.prepare(batchAudit.sql).bind(...batchAudit.params),
    db
      .prepare(
        `UPDATE inventory_batch AS b SET allocated_quantity=allocated_quantity-(SELECT quantity FROM (${releases}) released WHERE released.batch_id=b.id),updated_at=?,row_version=row_version+1 WHERE b.id IN(SELECT batch_id FROM (${releases}))`,
      )
      .bind(...allocationParams, now, ...allocationParams),
    db.prepare(allocationAudit.sql).bind(...allocationAudit.params),
    db
      .prepare(
        deleteAllocations
          ? `DELETE FROM supply_allocation AS sa WHERE ${allocationsWhere}`
          : `UPDATE supply_allocation AS sa SET status='released',updated_at=? WHERE ${allocationsWhere}`,
      )
      .bind(...(deleteAllocations ? allocationParams : [now, ...allocationParams])),
  ];
  return statements;
}

export async function releaseStockForContract(
  db: D1Database,
  contractId: number,
  now: string,
  context: AllocationAuditContext,
  deleteAllocations = false,
): Promise<void> {
  await runGuardedBatch(
    db,
    releaseStockStatements(db, contractId, now, context, deleteAllocations),
  );
}
