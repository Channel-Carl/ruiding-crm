import { CONTRACT_ITEM_REMAINING_QTY_SQL } from './delivery-sql';
import { batchFifoGuards, loadBatchFifoStock } from './batch-fifo';
import { runGuardedBatch } from '../db/transaction/guarded-batch';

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
export async function autoLockStockForContract(
  db: D1Database,
  contractId: number,
  now: string,
): Promise<LockResult> {
  // 1. 查询该合同下仍有未发货数量且属于数量批次（batch）的产品明细
  const itemRows = await db
    .prepare(
      `SELECT
        ci.id AS contract_item_id,
        ci.product_id,
        ci.quantity AS contract_quantity,
        (${CONTRACT_ITEM_REMAINING_QTY_SQL}) AS remaining_quantity,
        p.inventory_mode,
        COALESCE((
          SELECT SUM(sa.allocated_quantity)
          FROM supply_allocation sa
          WHERE sa.contract_item_id = ci.id AND sa.status = 'active'
        ), 0) AS active_locked_quantity
      FROM contract_item ci
      JOIN product p ON p.id = ci.product_id
      WHERE ci.contract_id = ?
        AND p.inventory_mode = 'batch'
      ORDER BY ci.seq_no ASC, ci.id ASC`,
    )
    .bind(contractId)
    .all<{
      contract_item_id: number;
      product_id: number;
      contract_quantity: number;
      remaining_quantity: number;
      inventory_mode: string | null;
      active_locked_quantity: number;
    }>();

  const lockedItemsCount = 0;
  let lockedBatchesCount = 0;

  for (const item of itemRows.results ?? []) {
    const needed = Math.max(0, item.remaining_quantity - item.active_locked_quantity);
    if (needed <= 0) continue;

    const stock = await loadBatchFifoStock(db, item.product_id);

    let remainingToLock = needed;
    const statements: D1PreparedStatement[] = [];
    const locks: Array<{ batchId: number; quantity: number }> = [];

    for (const batch of stock.batches) {
      if (remainingToLock <= 0) break;
      const allocQty = Math.min(remainingToLock, batch.on_hand_quantity - batch.allocated_quantity);
      if (allocQty === 0) continue;
      locks.push({ batchId: batch.id, quantity: allocQty });
      statements.push(
        db
          .prepare(
            `UPDATE inventory_batch
             SET allocated_quantity = allocated_quantity + ?, row_version = row_version + 1, updated_at = ?
             WHERE id = ?`,
          )
          .bind(allocQty, now, batch.id),
        db
          .prepare(
            `INSERT INTO supply_allocation (
              contract_item_id, allocation_source_type, inventory_batch_id,
              allocated_quantity, status, created_at, updated_at
            ) VALUES (?, 'on_hand_batch', ?, ?, 'active', ?, ?)`,
          )
          .bind(item.contract_item_id, batch.id, allocQty, now, now),
      );
      remainingToLock -= allocQty;
      lockedBatchesCount += allocQty;
    }

    if (statements.length > 0) {
      const guard = batchFifoGuards(stock);
      guard.conditions.push(`(SELECT (${CONTRACT_ITEM_REMAINING_QTY_SQL}) FROM contract_item ci WHERE ci.id = ?) >= ?`);
      guard.params.push(item.contract_item_id, item.active_locked_quantity + needed - remainingToLock);
      guard.conditions.push(`(SELECT COALESCE(SUM(allocated_quantity), 0) FROM supply_allocation
        WHERE contract_item_id = ? AND status = 'active') = ?`);
      guard.params.push(item.contract_item_id, item.active_locked_quantity);
      statements.unshift(db.prepare(`INSERT INTO audit_log
        (account_id, action, entity_type, entity_id, after_json, request_id, created_at)
        SELECT NULL, CASE WHEN ${guard.conditions.join(' AND ')} THEN 'inventory.batch_auto_allocated' ELSE NULL END,
          'contract', ?, ?, ?, ?`).bind(...guard.params, contractId,
          JSON.stringify({ contractItemId: item.contract_item_id, order: 'inbound_date', locks }),
          `fifo-lock-${crypto.randomUUID()}`, now));
      await runGuardedBatch(db, statements, 'FIFO 锁库条件已变化，请刷新后重试');
    }
  }

  return { lockedItemsCount, lockedBatchesCount };
}

/**
 * 当期初建账确认或采购收货完成使批次库存增加时，
 * 自动为所有等待履约该产品的生效合同（按合同创建先后顺序）补充分配批次锁定。
 */
export async function autoLockBatchForPendingContracts(
  db: D1Database,
  productId: number,
  now: string,
): Promise<number> {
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

  let totalLocked = 0;
  for (const row of pendingContracts.results ?? []) {
    const res = await autoLockStockForContract(db, row.contract_id, now);
    totalLocked += res.lockedBatchesCount;
  }
  return totalLocked;
}

/**
 * 释放合同项下所有活动的锁定库存，并将数量批次的 allocated_quantity 扣减回退。
 * @param deleteAllocations 如果为 true，则物理删除 supply_allocation 记录（用于删除/替换 contract_item 前避开外键约束拦截）
 */
export async function releaseStockForContract(
  db: D1Database,
  contractId: number,
  now: string,
  deleteAllocations: boolean = false,
): Promise<void> {
  const activeAllocs = await db
    .prepare(
      `SELECT sa.id, sa.allocation_source_type, sa.inventory_batch_id, sa.allocated_quantity
       FROM supply_allocation sa
       JOIN contract_item ci ON ci.id = sa.contract_item_id
       WHERE ci.contract_id = ? AND sa.status = 'active'`,
    )
    .bind(contractId)
    .all<{
      id: number;
      allocation_source_type: string;
      inventory_batch_id: number | null;
      allocated_quantity: number;
    }>();

  const results = activeAllocs.results ?? [];
  if (results.length === 0) return;

  const statements: D1PreparedStatement[] = [];

  for (const alloc of results) {
    if (alloc.allocation_source_type === 'on_hand_batch' && alloc.inventory_batch_id) {
      statements.push(
        db
          .prepare(
            `UPDATE inventory_batch
             SET allocated_quantity = MAX(0, allocated_quantity - ?), updated_at = ?
             WHERE id = ?`,
          )
          .bind(alloc.allocated_quantity, now, alloc.inventory_batch_id),
      );
    }
    if (deleteAllocations) {
      statements.push(
        db.prepare(`DELETE FROM supply_allocation WHERE id = ?`).bind(alloc.id),
      );
    } else {
      statements.push(
        db
          .prepare(
            `UPDATE supply_allocation SET status = 'released', updated_at = ? WHERE id = ?`,
          )
          .bind(now, alloc.id),
      );
    }
  }

  if (statements.length > 0) {
    await db.batch(statements);
  }
}
