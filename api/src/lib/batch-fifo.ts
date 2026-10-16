import { AppError } from './errors';

/** All quantity-batch FIFO callers use this order. Same-day ties are stable. */
export const BATCH_FIFO_ORDER_SQL = 'b.inbound_date ASC, b.id ASC';

interface BatchSnapshot {
  id: number;
  batch_no: string;
  inbound_date: string;
  on_hand_quantity: number;
  allocated_quantity: number;
  inbound_cost_cents: number;
  row_version: number;
}
interface AllocationSnapshot {
  id: number;
  inventory_batch_id: number;
  contract_item_id: number;
  allocated_quantity: number;
}
export interface BatchFifoStock {
  productId: number;
  batches: BatchSnapshot[];
  allocations: AllocationSnapshot[];
}
export interface BatchAllocationTake {
  id: number;
  quantity: number;
}
export interface BatchDeduction {
  batchId: number;
  quantity: number;
  lockedQuantity: number;
  allocations: BatchAllocationTake[];
}
export interface BatchAllocationRelease {
  batchId: number;
  allocationId: number;
  quantity: number;
}
export interface BatchFifoPlan {
  deductions: BatchDeduction[];
  releases: BatchAllocationRelease[];
  costCents: number;
}

/** A consistent read of stock and reservations, shared by auto-lock and dispatch. */
export async function loadBatchFifoStock(
  db: D1Database,
  productId: number,
): Promise<BatchFifoStock> {
  const [batches, allocations] = await db.batch([
    db
      .prepare(
        `SELECT b.id, b.batch_no, b.inbound_date, b.on_hand_quantity,
      b.allocated_quantity, b.inbound_cost_cents, b.row_version
      FROM inventory_batch b WHERE b.product_id = ? AND b.custody_status = 'company'
        AND b.ownership = 'company' AND b.quality_status = 'qualified'
      ORDER BY ${BATCH_FIFO_ORDER_SQL}`,
      )
      .bind(productId),
    db
      .prepare(
        `SELECT sa.id, sa.inventory_batch_id, sa.contract_item_id, sa.allocated_quantity
      FROM supply_allocation sa JOIN inventory_batch b ON b.id = sa.inventory_batch_id
      WHERE b.product_id = ? AND sa.status = 'active'
        AND sa.allocation_source_type = 'on_hand_batch' ORDER BY sa.id ASC`,
      )
      .bind(productId),
  ]);
  const stock: BatchFifoStock = {
    productId,
    batches: batches!.results as unknown as BatchSnapshot[],
    allocations: allocations!.results as unknown as AllocationSnapshot[],
  };
  for (const batch of stock.batches) {
    const reserved = stock.allocations
      .filter((a) => a.inventory_batch_id === batch.id)
      .reduce((sum, a) => sum + a.allocated_quantity, 0);
    if (reserved !== batch.allocated_quantity || reserved > batch.on_hand_quantity) {
      throw new AppError('VALIDATION_ERROR', `批次 ${batch.batch_no} 的占用与库存不一致，请先核对`);
    }
  }
  return stock;
}

/** Guard the whole candidate pool: concurrent releases/new arrivals can change FIFO too. */
export function batchFifoGuards(stock: BatchFifoStock) {
  return batchFifoPoolGuards([stock]);
}

/** One bound JSON snapshot keeps large product/line sets below D1's parameter limit. */
export function batchFifoPoolGuards(stocks: readonly BatchFifoStock[]): {
  conditions: string[];
  params: unknown[];
} {
  return {
    conditions: [
      `NOT EXISTS(SELECT 1 FROM json_each(?) pool WHERE
    (SELECT COUNT(*) FROM inventory_batch WHERE product_id=json_extract(pool.value,'$.productId') AND custody_status='company' AND ownership='company' AND quality_status='qualified')!=json_array_length(json_extract(pool.value,'$.batches'))
    OR (SELECT COUNT(*) FROM supply_allocation sa JOIN inventory_batch b ON b.id=sa.inventory_batch_id WHERE b.product_id=json_extract(pool.value,'$.productId') AND sa.status='active' AND sa.allocation_source_type='on_hand_batch')!=json_array_length(json_extract(pool.value,'$.allocations'))
    OR EXISTS(SELECT 1 FROM json_each(json_extract(pool.value,'$.batches')) snapshot WHERE NOT EXISTS(
      SELECT 1 FROM inventory_batch b WHERE b.id=json_extract(snapshot.value,'$.id') AND b.product_id=json_extract(pool.value,'$.productId')
      AND b.row_version=json_extract(snapshot.value,'$.row_version') AND b.on_hand_quantity=json_extract(snapshot.value,'$.on_hand_quantity')
      AND b.allocated_quantity=json_extract(snapshot.value,'$.allocated_quantity') AND b.inbound_date=json_extract(snapshot.value,'$.inbound_date')
      AND b.inbound_cost_cents=json_extract(snapshot.value,'$.inbound_cost_cents') AND b.custody_status='company' AND b.ownership='company' AND b.quality_status='qualified'))
    OR EXISTS(SELECT 1 FROM json_each(json_extract(pool.value,'$.allocations')) snapshot WHERE NOT EXISTS(
      SELECT 1 FROM supply_allocation sa WHERE sa.id=json_extract(snapshot.value,'$.id') AND sa.status='active' AND sa.allocation_source_type='on_hand_batch'
      AND sa.inventory_batch_id=json_extract(snapshot.value,'$.inventory_batch_id') AND sa.contract_item_id=json_extract(snapshot.value,'$.contract_item_id')
      AND sa.allocated_quantity=json_extract(snapshot.value,'$.allocated_quantity'))))`,
    ],
    params: [JSON.stringify(stocks)],
  };
}

/** Shared mutable pool prevents two lines of one dispatch from selecting the same free units. */
export class BatchFifoPool {
  private readonly free = new Map<number, number>();
  private readonly remaining = new Map<number, number>();

  constructor(readonly stock: BatchFifoStock) {
    for (const batch of stock.batches)
      this.free.set(batch.id, batch.on_hand_quantity - batch.allocated_quantity);
    for (const allocation of stock.allocations)
      this.remaining.set(allocation.id, allocation.allocated_quantity);
  }

  take(contractItemId: number, quantity: number): BatchFifoPlan {
    const own = this.stock.allocations.filter((a) => a.contract_item_id === contractItemId);
    if (own.some((a) => !this.free.has(a.inventory_batch_id))) {
      throw new AppError('VALIDATION_ERROR', '合同锁定批次已不在合格公司库存中，请先核对');
    }
    const lockedBefore = own.reduce((sum, a) => sum + this.remaining.get(a.id)!, 0);
    const deductions: BatchDeduction[] = [];
    let needed = quantity;
    let lockedTaken = 0;
    let cost = 0n;
    for (const batch of this.stock.batches) {
      if (needed === 0) break;
      const allocations: BatchAllocationTake[] = [];
      let take = 0;
      for (const allocation of own.filter((a) => a.inventory_batch_id === batch.id)) {
        const locked = Math.min(needed - take, this.remaining.get(allocation.id)!);
        if (locked === 0) continue;
        allocations.push({ id: allocation.id, quantity: locked });
        this.remaining.set(allocation.id, this.remaining.get(allocation.id)! - locked);
        take += locked;
      }
      const lockedQuantity = take;
      const freeTaken = Math.min(needed - take, this.free.get(batch.id)!);
      this.free.set(batch.id, this.free.get(batch.id)! - freeTaken);
      take += freeTaken;
      if (take === 0) continue;
      deductions.push({ batchId: batch.id, quantity: take, lockedQuantity, allocations });
      lockedTaken += lockedQuantity;
      needed -= take;
      cost += BigInt(batch.inbound_cost_cents) * BigInt(take);
    }
    // Free earlier stock replaced some of this line's later reservations. Release only
    // the fulfilled part, keeping the earliest remaining reservations for partial delivery.
    let toRelease = Math.min(quantity - needed, lockedBefore) - lockedTaken;
    const releases: BatchAllocationRelease[] = [];
    for (const batch of [...this.stock.batches].reverse()) {
      for (const allocation of own.filter((a) => a.inventory_batch_id === batch.id).reverse()) {
        const release = Math.min(toRelease, this.remaining.get(allocation.id)!);
        if (release === 0) continue;
        releases.push({ batchId: batch.id, allocationId: allocation.id, quantity: release });
        this.remaining.set(allocation.id, this.remaining.get(allocation.id)! - release);
        this.free.set(batch.id, this.free.get(batch.id)! + release);
        toRelease -= release;
      }
    }
    if (cost > BigInt(Number.MAX_SAFE_INTEGER))
      throw new AppError('VALIDATION_ERROR', '出库成本超出安全计算范围');
    return { deductions, releases, costCents: Number(cost) };
  }
}
