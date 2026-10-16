import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { ProcurementRepository } from '../../api/src/db/repositories/procurement.repository';
import { createGoodsReceiptSchema } from '../../shared/src/schemas/procurement';
import { createOpeningBalanceSchema } from '../../shared/src/schemas/inventory';
import { InventoryRepository } from '../../api/src/db/repositories/inventory.repository';
import { autoLockStockForContract } from '../../api/src/lib/allocation-sql';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { sha256Hex } from '../../api/src/lib/crypto';
import { ContractMarginService } from '../../api/src/modules/contract/contract-margin.service';

const NOW = '2026-10-09T00:00:00.000Z';
const ADMIN = 99751;
const TOKEN = 'fake-fifo-admin';
const DENIED = 'fake-fifo-denied';
let sequence = 0;

async function insert(sql: string, ...values: (number | string | null)[]) {
  const row = await env.DB.prepare(`${sql} RETURNING id`)
    .bind(...values)
    .first<{ id: number }>();
  if (!row) throw new Error('Fixture was not created');
  return row.id;
}
async function product() {
  const key = `FAKE-FIFO-${++sequence}`;
  return insert(
    `INSERT INTO product (brand, brand_normalized, model, model_normalized, name,
    category, inventory_mode, unit, creates_customer_asset, created_at, updated_at)
    VALUES ('FAKE','fake',?,?,'Fake FIFO product','test','batch','件',0,?,?)`,
    key,
    key,
    NOW,
    NOW,
  );
}
async function opening(productId: number, quantity: number, cost: number, date: string) {
  const repo = new InventoryRepository(env.DB);
  const { id } = await repo.createOpeningBalance(
    {
      productId,
      inventoryMode: 'batch',
      quantity,
      unitCostCents: cost,
      currency: 'CNY',
      inboundDate: date,
    },
    {
      actorAccountId: ADMIN,
      requestId: crypto.randomUUID(),
      ipHash: 'test-ip',
      now: NOW,
      operationId: crypto.randomUUID(),
    },
  );
  await repo.confirmOpeningBalance(id, {
    actorAccountId: ADMIN,
    requestId: crypto.randomUUID(),
    ipHash: 'test-ip',
    now: NOW,
    operationId: crypto.randomUUID(),
  });
  const row = await env.DB.prepare(
    `SELECT inventory_batch_id AS id FROM inventory_movement
    WHERE reference_type='initial_import' AND reference_id=?`,
  )
    .bind(id)
    .first<{ id: number }>();
  if (!row) throw new Error('Opening batch was not created');
  return row.id;
}
async function contract(productId: number, quantities = [2]) {
  const contractId = await insert(
    `INSERT INTO contract (contract_no,title,status,amount_cents,
    actual_amount_cents,owner_account_id,created_by_account_id,sign_date,created_at,updated_at)
    VALUES (?,'Fake FIFO contract','signed',10000000,10000000,?,?,'2026-10-01',?,?)`,
    `RD261009${String(++sequence).padStart(3, '0')}`,
    ADMIN,
    ADMIN,
    NOW,
    NOW,
  );
  const items: number[] = [];
  for (const [i, quantity] of quantities.entries()) {
    items.push(
      await insert(
        `INSERT INTO contract_item (contract_id,seq_no,product_id,
      brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at)
      VALUES (?, ?, ?, 'FAKE','FIFO','Fake FIFO line',?,1000000,?, ?,?)`,
        contractId,
        i + 1,
        productId,
        quantity,
        quantity * 1000000,
        NOW,
        NOW,
      ),
    );
  }
  return { id: contractId, items };
}
async function reserve(itemId: number, batchId: number, quantity: number) {
  await env.DB.prepare(
    `UPDATE inventory_batch SET allocated_quantity=allocated_quantity+?,
    row_version=row_version+1 WHERE id=?`,
  )
    .bind(quantity, batchId)
    .run();
  return insert(
    `INSERT INTO supply_allocation (contract_item_id,allocation_source_type,
    inventory_batch_id,allocated_quantity,status,created_at,updated_at)
    VALUES (?,'on_hand_batch',?,?,'active',?,?)`,
    itemId,
    batchId,
    quantity,
    NOW,
    NOW,
  );
}
async function amounts(batchId: number) {
  return env.DB.prepare(
    `SELECT on_hand_quantity,allocated_quantity FROM inventory_batch WHERE id=?`,
  )
    .bind(batchId)
    .first<{ on_hand_quantity: number; allocated_quantity: number }>();
}
async function dispatch(
  id: number,
  items: { contractItemId: number; quantity: number }[],
  key = `fake-fifo-dispatch-${++sequence}`,
  db: D1Database = env.DB,
  token = TOKEN,
) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request('https://preview.crm.reading.trade/api/v1/deliveries', {
      method: 'POST',
      headers: {
        Origin: env.APP_ORIGIN,
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${token}`,
      },
      body: JSON.stringify({
        contractId: id,
        shippedDate: '2026-10-09',
        items,
        idempotencyKey: key,
      }),
    }),
    { ...env, DB: db },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}
function interceptWrite(change: () => Promise<void>): D1Database {
  let changed = false;
  return {
    prepare: env.DB.prepare.bind(env.DB),
    async batch(statements: D1PreparedStatement[]) {
      if (!changed && statements.length > 2) {
        changed = true;
        await change();
      }
      return env.DB.batch(statements);
    },
  } as unknown as D1Database;
}

beforeAll(async () => {
  for (const [id, token, admin] of [
    [ADMIN, TOKEN, 1],
    [ADMIN + 1, DENIED, 0],
  ] as const) {
    await env.DB.prepare(
      `INSERT INTO account (id,username,username_normalized,password_algorithm,
      password_iterations,password_salt,password_hash,display_name,is_admin,is_active,
      must_change_password,password_changed_at,created_at,updated_at)
      VALUES (?,?,?,'pbkdf2-sha256',1000,'fake-salt','fake-hash','Fake FIFO user',?,1,0,?,?,?)`,
    )
      .bind(id, token, token, admin, NOW, NOW, NOW)
      .run();
    await env.DB.prepare(
      `INSERT INTO session (account_id,token_hash,expires_at,absolute_expires_at,created_at,last_seen_at)
      VALUES (?,?,'2026-12-31T00:00:00.000Z','2026-12-31T00:00:00.000Z',?,?)`,
    )
      .bind(id, await sha256Hex(token), NOW, NOW)
      .run();
  }
});

describe('Quantity batches use business inbound dates for FIFO', () => {
  it('locks backfilled older stock first and lists its actual inbound date', async () => {
    const pid = await product();
    const later = await opening(pid, 5, 10000, '2026-09-30');
    const earlier = await opening(pid, 5, 20000, '2026-09-22');
    expect(earlier).toBeGreaterThan(later);
    const c = await contract(pid);
    await autoLockStockForContract(env.DB, c.id, NOW, {
      accountId: ADMIN,
      requestId: crypto.randomUUID(),
      ipHash: 'test-ip',
      causedByOperationId: crypto.randomUUID(),
    });
    expect((await amounts(earlier))?.allocated_quantity).toBe(2);
    expect((await amounts(later))?.allocated_quantity).toBe(0);
    const listed = await new InventoryRepository(env.DB).listBatches({
      productId: pid,
      page: 1,
      pageSize: 20,
    });
    expect(listed.items.map((b) => [b.id, b.inbound_date])).toEqual([
      [earlier, '2026-09-22'],
      [later, '2026-09-30'],
    ]);
    expect(
      await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM audit_log WHERE action='inventory.batch_auto_allocated'
      AND entity_id=?`,
      )
        .bind(c.id)
        .first(),
    ).toEqual({ n: 1 });
  });

  it('uses stable batch IDs for same-day ties and does not duplicate reservations on retry', async () => {
    const pid = await product();
    const first = await opening(pid, 1, 10000, '2026-09-22');
    const second = await opening(pid, 2, 20000, '2026-09-22');
    const c = await contract(pid);
    await autoLockStockForContract(env.DB, c.id, NOW, {
      accountId: ADMIN,
      requestId: crypto.randomUUID(),
      ipHash: 'test-ip',
      causedByOperationId: crypto.randomUUID(),
    });
    await autoLockStockForContract(env.DB, c.id, NOW, {
      accountId: ADMIN,
      requestId: crypto.randomUUID(),
      ipHash: 'test-ip',
      causedByOperationId: crypto.randomUUID(),
    });
    expect((await amounts(first))?.allocated_quantity).toBe(1);
    expect((await amounts(second))?.allocated_quantity).toBe(1);
    expect(
      (
        await env.DB.prepare(
          `SELECT SUM(allocated_quantity) AS n FROM supply_allocation
      WHERE contract_item_id=? AND status='active'`,
        )
          .bind(c.items[0]!)
          .first()
      )?.n,
    ).toBe(2);
  });

  it('reproduces the screenshot: ships two old units, releases the replaced new lock, protects other contracts and replays once', async () => {
    const pid = await product();
    const old = await opening(pid, 15, 284300, '2026-09-22');
    const recent = await opening(pid, 15, 278900, '2026-09-30');
    const c = await contract(pid);
    const other = await contract(pid, [10]);
    const oldLock = await reserve(c.items[0]!, old, 1);
    const newLock = await reserve(c.items[0]!, recent, 1);
    const otherLock = await reserve(other.items[0]!, old, 10);
    const items = [{ contractItemId: c.items[0]!, quantity: 2 }];
    const response = await dispatch(c.id, items, 'fake-screenshot-fifo');
    expect(response.status).toBe(201);
    const deliveryId = ((await response.json()) as { data: { id: number } }).data.id;
    expect(await amounts(old)).toEqual({ on_hand_quantity: 13, allocated_quantity: 10 });
    expect(await amounts(recent)).toEqual({ on_hand_quantity: 15, allocated_quantity: 0 });
    expect(
      (
        await env.DB.prepare(
          `SELECT id,status,allocated_quantity FROM supply_allocation
      WHERE id IN (?,?,?) ORDER BY id`,
        )
          .bind(oldLock, newLock, otherLock)
          .all()
      ).results,
    ).toEqual([
      { id: oldLock, status: 'consumed', allocated_quantity: 1 },
      { id: newLock, status: 'released', allocated_quantity: 1 },
      { id: otherLock, status: 'active', allocated_quantity: 10 },
    ]);
    expect(
      (
        await env.DB.prepare(
          `SELECT inventory_batch_id,quantity FROM inventory_movement
      WHERE movement_type='issue' AND reference_id=?`,
        )
          .bind(deliveryId)
          .all()
      ).results,
    ).toEqual([{ inventory_batch_id: old, quantity: 2 }]);
    expect(
      await env.DB.prepare(`SELECT cost_cents FROM delivery_item WHERE delivery_order_id=?`)
        .bind(deliveryId)
        .first(),
    ).toEqual({ cost_cents: 568600 });
    expect((await new ContractMarginService(env.DB).get(c.id)).knownCostCents).toBe(568600);
    expect((await dispatch(c.id, items, 'fake-screenshot-fifo')).status).toBe(201);
    expect(await amounts(old)).toEqual({ on_hand_quantity: 13, allocated_quantity: 10 });
    const audit = await env.DB.prepare(
      `SELECT request_id, after_json FROM audit_log WHERE json_extract(after_json, '$._audit.idempotency.key')='fake-screenshot-fifo'
      AND action='delivery_order.created'`,
    ).first<{ request_id: string; after_json: string }>();
    expect(audit!.request_id).not.toBe('fake-screenshot-fifo');
    expect(JSON.parse(audit!.after_json)._audit.idempotency.scope).toBe('delivery_order.created');
    expect(JSON.parse(audit!.after_json).batchFifo[0].releasedAllocations).toEqual([
      { batchId: recent, allocationId: newLock, quantity: 1 },
    ]);
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  });

  it('partial dispatch releases only fulfilled later reservations and leaves the unshipped remainder', async () => {
    const pid = await product();
    const old = await opening(pid, 5, 20000, '2026-09-01');
    const recent = await opening(pid, 5, 10000, '2026-09-30');
    const c = await contract(pid, [4]);
    const lock = await reserve(c.items[0]!, recent, 4);
    expect((await dispatch(c.id, [{ contractItemId: c.items[0]!, quantity: 2 }])).status).toBe(201);
    expect(await amounts(old)).toEqual({ on_hand_quantity: 3, allocated_quantity: 0 });
    expect(await amounts(recent)).toEqual({ on_hand_quantity: 5, allocated_quantity: 2 });
    expect(
      await env.DB.prepare('SELECT status,allocated_quantity FROM supply_allocation WHERE id=?')
        .bind(lock)
        .first(),
    ).toEqual({ status: 'active', allocated_quantity: 2 });
    expect((await dispatch(c.id, [{ contractItemId: c.items[0]!, quantity: 2 }])).status).toBe(201);
    expect(await amounts(old)).toEqual({ on_hand_quantity: 1, allocated_quantity: 0 });
    expect(await amounts(recent)).toEqual({ on_hand_quantity: 5, allocated_quantity: 0 });
  });

  it('multiple lines and repeated quantity lines share free stock and snapshot each actual batch cost', async () => {
    const pid = await product();
    const old = await opening(pid, 4, 20000, '2026-09-01');
    const recent = await opening(pid, 4, 10000, '2026-09-30');
    const c = await contract(pid, [3, 3]);
    const response = await dispatch(c.id, [
      { contractItemId: c.items[0]!, quantity: 1 },
      { contractItemId: c.items[0]!, quantity: 2 },
      { contractItemId: c.items[1]!, quantity: 3 },
    ]);
    expect(response.status).toBe(201);
    const deliveryId = ((await response.json()) as { data: { id: number } }).data.id;
    expect(await amounts(old)).toEqual({ on_hand_quantity: 0, allocated_quantity: 0 });
    expect(await amounts(recent)).toEqual({ on_hand_quantity: 2, allocated_quantity: 0 });
    expect(
      (
        await env.DB.prepare(
          `SELECT cost_cents FROM delivery_item WHERE delivery_order_id=? ORDER BY id`,
        )
          .bind(deliveryId)
          .all()
      ).results,
    ).toEqual([{ cost_cents: 20000 }, { cost_cents: 40000 }, { cost_cents: 40000 }]);
    expect(
      (
        await env.DB.prepare(
          `SELECT inventory_batch_id,SUM(quantity) AS quantity FROM inventory_movement
      WHERE reference_type='delivery_order' AND reference_id=? AND movement_type='issue' GROUP BY inventory_batch_id ORDER BY inventory_batch_id`,
        )
          .bind(deliveryId)
          .all()
      ).results,
    ).toEqual([
      { inventory_batch_id: old, quantity: 4 },
      { inventory_batch_id: recent, quantity: 2 },
    ]);
  });

  it.each(['version', 'date', 'arrival', 'reservation'] as const)(
    'concurrent %s changes reject the whole dispatch before stock, releases or audit are written',
    async (kind) => {
      const pid = await product();
      const old = await opening(pid, 5, 20000, '2026-09-01');
      const recent = await opening(pid, 5, 10000, '2026-09-30');
      const c = await contract(pid);
      const other = await contract(pid);
      const lock = await reserve(c.items[0]!, recent, 2);
      const db = interceptWrite(async () => {
        if (kind === 'version')
          await env.DB.prepare('UPDATE inventory_batch SET row_version=row_version+1 WHERE id=?')
            .bind(old)
            .run();
        if (kind === 'date')
          await env.DB.prepare("UPDATE inventory_batch SET inbound_date='2026-10-01' WHERE id=?")
            .bind(old)
            .run();
        if (kind === 'arrival')
          await env.DB.prepare(
            `INSERT INTO inventory_batch (batch_no,product_id,inbound_date,on_hand_quantity,created_at,updated_at)
        VALUES (?,?,'2026-08-01',1,?,?)`,
          )
            .bind(`FAKE-CONCURRENT-${sequence}`, pid, NOW, NOW)
            .run();
        if (kind === 'reservation') await reserve(other.items[0]!, old, 1);
      });
      const response = await dispatch(
        c.id,
        [{ contractItemId: c.items[0]!, quantity: 2 }],
        `fake-conflict-${kind}`,
        db,
      );
      expect(response.status).toBe(409);
      expect((await amounts(old))?.on_hand_quantity).toBe(5);
      expect((await amounts(recent))?.on_hand_quantity).toBe(5);
      expect(
        await env.DB.prepare('SELECT status,allocated_quantity FROM supply_allocation WHERE id=?')
          .bind(lock)
          .first(),
      ).toEqual({ status: 'active', allocated_quantity: 2 });
      expect(
        await env.DB.prepare('SELECT COUNT(*) AS n FROM delivery_order WHERE contract_id=?')
          .bind(c.id)
          .first(),
      ).toEqual({ n: 0 });
      expect(
        await env.DB.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE request_id=?')
          .bind(`fake-conflict-${kind}`)
          .first(),
      ).toEqual({ n: 0 });
    },
  );

  it('auto-lock is guarded against concurrent stock changes', async () => {
    const pid = await product();
    const batch = await opening(pid, 5, 10000, '2026-09-01');
    const c = await contract(pid);
    const db = interceptWrite(async () => {
      await env.DB.prepare('UPDATE inventory_batch SET row_version=row_version+1 WHERE id=?')
        .bind(batch)
        .run();
    });
    await expect(
      autoLockStockForContract(db, c.id, NOW, {
        accountId: ADMIN,
        requestId: crypto.randomUUID(),
        ipHash: 'test-ip',
        causedByOperationId: crypto.randomUUID(),
      }),
    ).rejects.toMatchObject({
      code: 'STALE_WRITE',
    });
    expect((await amounts(batch))?.allocated_quantity).toBe(0);
    expect(
      await env.DB.prepare(`SELECT COUNT(*) AS n FROM supply_allocation WHERE contract_item_id=?`)
        .bind(c.items[0]!)
        .first(),
    ).toEqual({ n: 0 });
  });

  it('205 candidate batches fit the JSON snapshot guard without a per-batch binding explosion', async () => {
    const pid = await product();
    await env.DB.batch(
      Array.from({ length: 205 }, (_, i) =>
        env.DB.prepare(
          `INSERT INTO inventory_batch
      (batch_no,product_id,inbound_date,on_hand_quantity,created_at,updated_at)
      VALUES (?,?,'2026-09-01',1,?,?)`,
        ).bind(`FAKE-MANY-${pid}-${i}`, pid, NOW, NOW),
      ),
    );
    const c = await contract(pid);
    await autoLockStockForContract(env.DB, c.id, NOW, {
      accountId: ADMIN,
      requestId: crypto.randomUUID(),
      ipHash: 'test-ip',
      causedByOperationId: crypto.randomUUID(),
    });
    expect((await dispatch(c.id, [{ contractItemId: c.items[0]!, quantity: 2 }])).status).toBe(201);
    expect(
      await env.DB.prepare(
        'SELECT SUM(on_hand_quantity) AS n FROM inventory_batch WHERE product_id=?',
      )
        .bind(pid)
        .first(),
    ).toEqual({ n: 203 });
  });

  it('permission checks and inconsistent reservations block writes', async () => {
    const pid = await product();
    const batch = await opening(pid, 5, 10000, '2026-09-01');
    const c = await contract(pid);
    const items = [{ contractItemId: c.items[0]!, quantity: 2 }];
    expect((await dispatch(c.id, items, 'fake-denied-fifo', env.DB, DENIED)).status).toBe(403);
    await env.DB.prepare('UPDATE inventory_batch SET allocated_quantity=1 WHERE id=?')
      .bind(batch)
      .run();
    const response = await dispatch(c.id, items, 'fake-invalid-fifo');
    expect(response.status).toBe(422);
    expect((await amounts(batch))?.on_hand_quantity).toBe(5);
    expect(
      await env.DB.prepare('SELECT COUNT(*) AS n FROM delivery_order WHERE contract_id=?')
        .bind(c.id)
        .first(),
    ).toEqual({ n: 0 });
  });
});

async function purchase(pid: number) {
  const supplier = await insert(
    `INSERT INTO supplier (name,normalized_name,created_at,updated_at)
    VALUES (?,?,?,?)`,
    `Fake FIFO ${++sequence}`,
    `fake-fifo-${sequence}`,
    NOW,
    NOW,
  );
  const po = await insert(
    `INSERT INTO purchase_order (order_no,supplier_id,status,owner_account_id,created_at,updated_at)
    VALUES (?,?,'ordered',?,?,?)`,
    `FAKE-FIFO-PO-${++sequence}`,
    supplier,
    ADMIN,
    NOW,
    NOW,
  );
  const item = await insert(
    `INSERT INTO purchase_order_item (purchase_order_id,product_id,ordered_quantity,
    unit_price_cents,total_price_cents,created_at,updated_at) VALUES (?,?,10,10000,100000,?,?)`,
    po,
    pid,
    NOW,
    NOW,
  );
  return { po, item };
}
async function receive(po: number, item: number, date: string, batchNo: string) {
  const repo = new ProcurementRepository(env.DB);
  const id = await repo.createGoodsReceipt(
    {
      purchaseOrderId: po,
      receiptDate: date,
      items: [
        {
          purchaseOrderItemId: item,
          quantity: 1,
          qualityStatus: 'qualified',
          inventoryMode: 'batch',
        },
      ],
      idempotencyKey: `fake-fifo-gr-${++sequence}`,
    },
    {
      actorAccountId: ADMIN,
      requestId: crypto.randomUUID(),
      ipHash: 'test-ip',
      now: NOW,
      operationId: crypto.randomUUID(),
    },
  );
  const confirm = () =>
    repo.confirmGoodsReceipt(id, [{ purchaseOrderItemId: item, batchNo }], {
      actorAccountId: ADMIN,
      requestId: crypto.randomUUID(),
      ipHash: 'test-ip',
      now: NOW,
      operationId: crypto.randomUUID(),
    });
  return { id, confirm };
}
describe('Receiving preserves inbound-date and cost layers', () => {
  it('uses receipt dates for new batches and reuses only identical same-day purchase layers', async () => {
    const pid = await product();
    const p = await purchase(pid);
    const name = `FAKE-FIFO-BATCH-${++sequence}`;
    const first = await receive(p.po, p.item, '2026-09-22', name);
    await first.confirm();
    const second = await receive(p.po, p.item, '2026-09-22', name);
    await second.confirm();
    const b = await env.DB.prepare(
      `SELECT id,inbound_date,on_hand_quantity,inbound_cost_cents FROM inventory_batch WHERE batch_no=?`,
    )
      .bind(name)
      .first<{
        id: number;
        inbound_date: string;
        on_hand_quantity: number;
        inbound_cost_cents: number;
      }>();
    expect(b).toMatchObject({
      inbound_date: '2026-09-22',
      on_hand_quantity: 2,
      inbound_cost_cents: 10000,
    });
    const snapshot = await env.DB.prepare('SELECT * FROM inventory_batch WHERE id=?')
      .bind(b!.id)
      .first();
    const later = await receive(p.po, p.item, '2026-09-30', name);
    await expect(later.confirm()).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(
      await env.DB.prepare('SELECT * FROM inventory_batch WHERE id=?').bind(b!.id).first(),
    ).toEqual(snapshot);
    expect(
      await env.DB.prepare('SELECT status FROM goods_receipt WHERE id=?').bind(later.id).first(),
    ).toEqual({ status: 'draft' });
    expect(
      await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM inventory_movement WHERE reference_type='goods_receipt' AND reference_id=?`,
      )
        .bind(later.id)
        .first(),
    ).toEqual({ n: 0 });
    const separate = await receive(p.po, p.item, '2026-09-30', `${name}-LATER`);
    await separate.confirm();
    expect(
      await env.DB.prepare('SELECT inbound_date FROM inventory_batch WHERE batch_no=?')
        .bind(`${name}-LATER`)
        .first(),
    ).toEqual({ inbound_date: '2026-09-30' });
  });
  it('rejects different purchase sources and changed unit cost in an existing date layer', async () => {
    const pid = await product();
    const p = await purchase(pid);
    const name = `FAKE-FIFO-BATCH-${++sequence}`;
    await (await receive(p.po, p.item, '2026-09-22', name)).confirm();
    // A second line under the same supplier/PO still represents a different cost source.
    const different = await insert(
      `INSERT INTO purchase_order_item (purchase_order_id,product_id,ordered_quantity,
      unit_price_cents,total_price_cents,created_at,updated_at) VALUES (?,?,10,10000,100000,?,?)`,
      p.po,
      pid,
      NOW,
      NOW,
    );
    await expect(
      (await receive(p.po, different, '2026-09-22', name)).confirm(),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await env.DB.prepare(
      'UPDATE purchase_order_item SET unit_price_cents=20000,total_price_cents=200000 WHERE id=?',
    )
      .bind(p.item)
      .run();
    await expect((await receive(p.po, p.item, '2026-09-22', name)).confirm()).rejects.toMatchObject(
      { code: 'VALIDATION_ERROR' },
    );
    expect(
      await env.DB.prepare(
        'SELECT on_hand_quantity,inbound_cost_cents FROM inventory_batch WHERE batch_no=?',
      )
        .bind(name)
        .first(),
    ).toEqual({ on_hand_quantity: 1, inbound_cost_cents: 10000 });
  });
  it('rejects invalid calendar dates before writing an opening or receipt', () => {
    expect(
      createOpeningBalanceSchema.safeParse({
        productId: 1,
        inventoryMode: 'batch',
        quantity: 1,
        unitCostCents: 10000,
        currency: 'CNY',
        inboundDate: '2026-02-30',
      }).success,
    ).toBe(false);
    expect(
      createGoodsReceiptSchema.safeParse({
        purchaseOrderId: 1,
        receiptDate: '2026-02-30',
        items: [
          {
            purchaseOrderItemId: 1,
            quantity: 1,
            qualityStatus: 'qualified',
            inventoryMode: 'batch',
          },
        ],
        idempotencyKey: 'fake-invalid-date',
      }).success,
    ).toBe(false);
  });
});
