import { CONTRACT_ITEM_REMAINING_QTY_SQL } from './delivery-sql';

export interface LockResult {
  lockedItemsCount: number;
  lockedBatchesCount: number;
}

/**
 * 针对指定合同，按照先进先出（FIFO）原则自动锁定在库合格现货。
 * - 序列号实物（serial）：按入库日期升序（inbound_date ASC, id ASC）锁定 inventory_item；
 * - 数量批次（batch）：按批次 ID 升序（id ASC）锁定 inventory_batch 余额并累加 allocated_quantity。
 * 现货不足时不抛错，最大限度锁定当前已有现货。
 */
export async function autoLockStockForContract(
  db: D1Database,
  contractId: number,
  now: string,
): Promise<LockResult> {
  // 1. 查询该合同下仍有未发货数量且属于 serial 或 batch 的产品明细
  const itemRows = await db
    .prepare(
      `SELECT
        ci.id AS contract_item_id,
        ci.product_id,
        ci.quantity AS contract_quantity,
        (${CONTRACT_ITEM_REMAINING_QTY_SQL}) AS remaining_quantity,
        p.inventory_mode,
        COALESCE(p.creates_customer_asset, 0) AS creates_customer_asset,
        COALESCE((
          SELECT SUM(sa.allocated_quantity)
          FROM supply_allocation sa
          WHERE sa.contract_item_id = ci.id AND sa.status = 'active'
        ), 0) AS active_locked_quantity
      FROM contract_item ci
      JOIN product p ON p.id = ci.product_id
      WHERE ci.contract_id = ?
        AND (p.inventory_mode IN ('serial', 'batch') OR (p.inventory_mode IS NULL AND p.creates_customer_asset = 1))
      ORDER BY ci.seq_no ASC, ci.id ASC`,
    )
    .bind(contractId)
    .all<{
      contract_item_id: number;
      product_id: number;
      contract_quantity: number;
      remaining_quantity: number;
      inventory_mode: string | null;
      creates_customer_asset: number;
      active_locked_quantity: number;
    }>();

  let lockedItemsCount = 0;
  let lockedBatchesCount = 0;

  for (const item of itemRows.results ?? []) {
    const isSerial =
      item.inventory_mode === 'serial' ||
      (item.inventory_mode === null && item.creates_customer_asset === 1);
    const needed = Math.max(0, item.remaining_quantity - item.active_locked_quantity);
    if (needed <= 0) continue;

    if (isSerial) {
      // 查询未被任何活动供应分配锁定、未被有效资产链接占用、在库合格的实物设备，严格按 FIFO 排序
      const availableItems = await db
        .prepare(
          `SELECT id, serial_no, inbound_date
           FROM inventory_item
           WHERE product_id = ?
             AND custody_status = 'company'
             AND ownership = 'company'
             AND quality_status = 'qualified'
             AND archived_at IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM supply_allocation
               WHERE inventory_item_id = inventory_item.id AND status = 'active'
             )
             AND NOT EXISTS (
               SELECT 1 FROM asset_inventory_item_link
               WHERE inventory_item_id = inventory_item.id AND is_active = 1
             )
           ORDER BY inbound_date ASC, id ASC
           LIMIT ?`,
        )
        .bind(item.product_id, needed)
        .all<{ id: number; serial_no: string; inbound_date: string }>();

      const itemsToLock = availableItems.results ?? [];
      if (itemsToLock.length > 0) {
        const statements: D1PreparedStatement[] = itemsToLock.map((inv) =>
          db
            .prepare(
              `INSERT INTO supply_allocation (
                contract_item_id, allocation_source_type, inventory_item_id,
                allocated_quantity, status, created_at, updated_at
              ) VALUES (?, 'on_hand_item', ?, 1, 'active', ?, ?)`,
            )
            .bind(item.contract_item_id, inv.id, now, now),
        );
        await db.batch(statements);
        lockedItemsCount += itemsToLock.length;
      }
    } else if (item.inventory_mode === 'batch') {
      // 数量批次产品：查询有可用余额的合格在库批次，按 FIFO（id ASC）锁定
      const availableBatches = await db
        .prepare(
          `SELECT id, batch_no, (on_hand_quantity - allocated_quantity) AS available_quantity
           FROM inventory_batch
           WHERE product_id = ?
             AND custody_status = 'company'
             AND ownership = 'company'
             AND quality_status = 'qualified'
             AND (on_hand_quantity - allocated_quantity) > 0
           ORDER BY id ASC`,
        )
        .bind(item.product_id)
        .all<{ id: number; batch_no: string; available_quantity: number }>();

      let remainingToLock = needed;
      const statements: D1PreparedStatement[] = [];

      for (const batch of availableBatches.results ?? []) {
        if (remainingToLock <= 0) break;
        const allocQty = Math.min(remainingToLock, batch.available_quantity);
        statements.push(
          db
            .prepare(
              `UPDATE inventory_batch
               SET allocated_quantity = allocated_quantity + ?, updated_at = ?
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
        await db.batch(statements);
      }
    }
  }

  return { lockedItemsCount, lockedBatchesCount };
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
