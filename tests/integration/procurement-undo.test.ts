import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import worker from '../../api/src/index';
import { SetupService } from '../../api/src/modules/auth/setup.service';
import {
  AccountRepository,
  type AccountRow,
} from '../../api/src/db/repositories/account.repository';
import { AccountService } from '../../api/src/modules/system/account.service';
import { AuditService } from '../../api/src/modules/system/audit.service';
import { ProcurementService } from '../../api/src/modules/procurement/procurement.service';
import { ProcurementUndoService } from '../../api/src/modules/procurement/procurement-undo.service';
import { GoodsReceiptUndoRepository } from '../../api/src/db/repositories/procurement-undo.repository';
import { DeliveryService } from '../../api/src/modules/delivery/delivery.service';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const now = '2026-10-17T06:00:00.000Z';
const context = () => ({
  now,
  requestId: crypto.randomUUID(),
  ipHash: null,
  actorAccountId: 0,
  operationId: crypto.randomUUID(),
});
const opContext = () => ({ ...context(), ipHash: null });
let root: AccountRow;
let plain: AccountRow;
let other: AccountRow;
const procurement = (db = env.DB) => new ProcurementService(db);
const undo = (db = env.DB) => new ProcurementUndoService(db);
const body = (rowVersion: number) => ({
  rowVersion,
  reason: '收货误录，撤回此单',
  idempotencyKey: crypto.randomUUID(),
});
let seq = 0;

async function baseOrder(mode: 'serial' | 'batch') {
  seq += 1;
  const supplierId = (await env.DB.prepare(
    `INSERT INTO supplier (name, normalized_name, is_active, row_version, created_at, updated_at)
       VALUES (?, ?, 1, 1, ?, ?) RETURNING id`,
  )
    .bind(`撤回供应商${seq}`, `撤回供应商${seq}`, now, now)
    .first<{ id: number }>())!.id;
  const productId = (await env.DB.prepare(
    `INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category,
         inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
       VALUES ('RD', 'rd', ?, ?, '收货撤回产品', 'chromatograph', ?, '台', ?, 1, 1, ?, ?)
       RETURNING id`,
  )
    .bind(`PU-${seq}`, `pu-${seq}`, mode, mode === 'serial' ? 1 : 0, now, now)
    .first<{ id: number }>())!.id;
  const poId = (await env.DB.prepare(
    `INSERT INTO purchase_order (order_no, supplier_id, currency, fx_rate, status,
         total_amount_cents, owner_account_id, order_date, row_version, created_at, updated_at)
       VALUES (?, ?, 'CNY', 100000000, 'ordered', 50000, ?, '2026-10-01', 1, ?, ?)
       RETURNING id`,
  )
    .bind(`PO-UNDO-${seq}`, supplierId, root.id, now, now)
    .first<{ id: number }>())!.id;
  const poItemId = (await env.DB.prepare(
    `INSERT INTO purchase_order_item (purchase_order_id, product_id, ordered_quantity,
         cancelled_quantity, unit_price_cents, total_price_cents, currency, fx_rate, created_at, updated_at)
       VALUES (?, ?, 1, 0, 50000, 50000, 'CNY', 100000000, ?, ?) RETURNING id`,
  )
    .bind(poId, productId, now, now)
    .first<{ id: number }>())!.id;
  return { supplierId, productId, poId, poItemId };
}

async function confirmedReceipt(mode: 'serial' | 'batch' = 'serial') {
  const base = await baseOrder(mode);
  const receiptId = await procurement().createGoodsReceipt(
    {
      purchaseOrderId: base.poId,
      receiptDate: '2026-10-08',
      items: [
        {
          purchaseOrderItemId: base.poItemId,
          quantity: 1,
          qualityStatus: 'qualified',
          inventoryMode: mode,
        },
      ],
      idempotencyKey: crypto.randomUUID(),
    },
    { ...opContext(), actorAccountId: root.id },
  );
  await procurement().confirmGoodsReceipt(
    receiptId,
    [
      {
        purchaseOrderItemId: base.poItemId,
        ...(mode === 'serial' ? { serialNos: [`SN-PU-${seq}`] } : { batchNo: `B-PU-${seq}` }),
      },
    ],
    { ...opContext(), actorAccountId: root.id },
  );
  const source = await env.DB.prepare(
    `SELECT id,before_json,after_json FROM audit_log
     WHERE action='goods_receipt.confirm' AND entity_id=?`,
  )
    .bind(receiptId)
    .first<{ id: number; before_json: string | null; after_json: string }>();
  return { ...base, receiptId, source: source! };
}

async function rawReceipt(id: number) {
  return env.DB.prepare('SELECT * FROM goods_receipt WHERE id=?')
    .bind(id)
    .first<Record<string, unknown>>();
}
async function receivedItems(receiptId: number) {
  return env.DB.prepare(
    `SELECT ii.id, ii.serial_no FROM inventory_item ii
     JOIN goods_receipt_item gri ON gri.id = ii.receipt_item_id
     WHERE gri.goods_receipt_id = ?`,
  )
    .bind(receiptId)
    .all<{ id: number; serial_no: string }>()
    .then((r) => r.results ?? []);
}
async function successfulReversals(receiptId: number) {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM audit_log WHERE action='goods_receipt.reverse' AND entity_id=?",
  )
    .bind(receiptId)
    .first<{ n: number }>();
  return row!.n;
}
function hookDb(callback: () => Promise<unknown>, fail = false) {
  let injected = false;
  return {
    prepare: env.DB.prepare.bind(env.DB),
    batch: async (statements: D1PreparedStatement[]) => {
      if (!injected) {
        injected = true;
        await callback();
      }
      return env.DB.batch(
        fail
          ? [...statements, env.DB.prepare('INSERT INTO receipt_undo_fault VALUES(1)')]
          : statements,
      );
    },
  } as unknown as D1Database;
}
async function token(actor: AccountRow) {
  const raw = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO session(account_id,token_hash,expires_at,absolute_expires_at,created_at,last_seen_at) VALUES(?,?,'2099-01-01T00:00:00.000Z','2099-01-01T00:00:00.000Z',?,?)",
  )
    .bind(actor.id, await sha256Hex(raw), now, now)
    .run();
  return `${SESSION_COOKIE_NAME}=${raw}`;
}
async function call(path: string, cookie?: string, input?: unknown) {
  const ctx = createExecutionContext();
  const headers = new Headers({ Origin: env.APP_ORIGIN ?? 'https://preview.crm.reading.trade' });
  if (cookie) headers.set('Cookie', cookie);
  if (input) headers.set('Content-Type', 'application/json');
  const response = await worker.fetch(
    new Request(`https://preview.crm.reading.trade/api/v1/system/audit-logs/${path}`, {
      headers,
      method: input ? 'POST' : 'GET',
      ...(input ? { body: JSON.stringify(input) } : {}),
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

/** Build a live delivery that consumes one received serial item, then reverses it. */
async function deliverAndReverse(base: { productId: number }, inventoryItemId: number) {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO organization_unit (id, name, normalized_name, type, created_at, updated_at)
     VALUES (9941, '收货下游客户', '收货下游客户', 'department', ?, ?)`,
  )
    .bind(now, now)
    .run();
  const contractId = (await env.DB.prepare(
    `INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents,
         owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
       VALUES (?, '收货下游合同', 'performing', 50000, 50000, ?, ?, '2026-10-01', 1, ?, ?)
       RETURNING id`,
  )
    .bind(`RD${String(300000000 + seq)}`, root.id, root.id, now, now)
    .first<{ id: number }>())!.id;
  const contractItemId = (await env.DB.prepare(
    `INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot,
         description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
       VALUES (?, 1, ?, 'RD', ?, '收货下游', 1, 50000, 50000, ?, ?) RETURNING id`,
  )
    .bind(contractId, base.productId, `PU-${seq}`, now, now)
    .first<{ id: number }>())!.id;
  const assetId = (await env.DB.prepare(
    `INSERT INTO asset (source_type, contract_item_id, product_id, brand, brand_normalized, model,
         model_normalized, owner_organization_unit_id, installed_organization_unit_id, quantity,
         lifecycle_status, row_version, created_at, updated_at)
       VALUES ('our_contract', ?, ?, 'RD', 'rd', ?, ?, 9941, 9941, 1, 'planned', 1, ?, ?)
       RETURNING id`,
  )
    .bind(contractItemId, base.productId, `PU-${seq}`, `pu-${seq}`, now, now)
    .first<{ id: number }>())!.id;
  const delivery = await new DeliveryService(env.DB).createDeliveryOrder(
    {
      contractId,
      shippedDate: '2026-10-09',
      items: [{ contractItemId, inventoryItemId, quantity: 1 }],
      idempotencyKey: crypto.randomUUID(),
    },
    { ...opContext(), actorAccountId: root.id },
  );
  const deliveryId = delivery.id;
  await new DeliveryService(env.DB).reverseDeliveryOrder(
    deliveryId,
    { reason: '下游发货冲销', rowVersion: 1 },
    { ...opContext(), actorAccountId: root.id },
  );
  return { contractId, contractItemId, assetId, deliveryId };
}

describe('goods receipt reversal through audit logs', () => {
  beforeAll(async () => {
    await new SetupService(env.DB).createAdmin({
      ...context(),
      username: 'receipt-undo-root',
      displayName: '收货撤回管理员',
      password: 'UndoSecret123!',
      bootstrapToken: 'test',
      expectedToken: 'test',
    });
    root = (await new AccountRepository(env.DB).findByNormalizedUsername('receipt-undo-root'))!;
    for (const [username, isAdmin] of [
      ['receipt-undo-plain', false],
      ['receipt-undo-other', true],
    ] as const) {
      const account = await new AccountService(env.DB).create({
        ...context(),
        actor: root,
        username,
        displayName: username,
        temporaryPassword: 'UndoPlain123!',
        isAdmin,
      });
      await env.DB.prepare('UPDATE account SET must_change_password=0 WHERE id=?')
        .bind(account.id)
        .run();
      const row = (await new AccountRepository(env.DB).findById(account.id))!;
      if (isAdmin) other = row;
      else plain = row;
    }
  });

  it('routes require current admin and a strict body; manual reverse still works', async () => {
    const f = await confirmedReceipt();
    for (const suffix of ['undo-preview', 'undo']) {
      const input = suffix === 'undo' ? body(2) : undefined;
      expect((await call(`${f.source.id}/${suffix}`, undefined, input)).status).toBe(401);
      expect((await call(`${f.source.id}/${suffix}`, await token(plain), input)).status).toBe(403);
    }
    const cookie = await token(root);
    expect((await call(`${f.source.id}/undo`, cookie, { ...body(2), extra: 1 })).status).toBe(422);
    const preview = await call(`${f.source.id}/undo-preview`, cookie);
    expect(preview.status).toBe(200);
    const data = (
      (await preview.json()) as {
        data: { targetStatus: string; eligible: boolean; goodsReceipt: { status: string } };
      }
    ).data;
    expect(data.targetStatus).toBe('reversed');
    expect(data.eligible).toBe(true);
    expect(data.goodsReceipt.status).toBe('confirmed');
  });

  it('withdraws exactly once, restores the receipt effect and links the source audit', async () => {
    const f = await confirmedReceipt();
    const items = await receivedItems(f.receiptId);
    expect(items).toHaveLength(1);
    const original = await rawReceipt(f.receiptId);
    const preview = await undo().preview(f.source.id, root.id);
    expect(preview.eligible).toBe(true);
    const input = { ...context(), actor: root, ...body(preview.goodsReceipt!.rowVersion) };
    const result = await undo().execute(f.source.id, input);
    expect(result).toMatchObject({
      replayed: false,
      sourceAuditLogId: f.source.id,
      applied: { status: 'reversed', goodsReceiptId: f.receiptId },
    });
    const after = await rawReceipt(f.receiptId);
    expect(after!.status).toBe('reversed');
    expect(after!.row_version).toBe(Number(original!.row_version) + 1);
    const restored = await env.DB.prepare(
      'SELECT ownership,custody_status,archived_at FROM inventory_item WHERE id=?',
    )
      .bind(items[0]!.id)
      .first<Record<string, unknown>>();
    expect(restored).toEqual({
      ownership: 'supplier',
      custody_status: 'supplier',
      archived_at: now,
    });
    const po = await env.DB.prepare('SELECT status FROM purchase_order WHERE id=?')
      .bind(f.poId)
      .first<{ status: string }>();
    expect(po!.status).toBe('ordered');
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM inventory_movement WHERE inventory_item_id=? AND movement_type='reversal'",
      )
        .bind(items[0]!.id)
        .first<{ n: number }>(),
    ).toEqual({ n: 1 });
    const audit = await new AuditService(env.DB).detail(result.undoAuditLogId);
    expect(audit.trace).toMatchObject({
      sourceAuditLogId: f.source.id,
      sourceAction: 'goods_receipt.confirm',
      sourceOperationId: JSON.parse(f.source.after_json)._audit.operationId,
    });
    expect((await new AuditService(env.DB).detail(f.source.id)).undo).toEqual({
      status: 'processed',
      auditLogId: result.undoAuditLogId,
    });
    const replay = await undo().execute(f.source.id, { ...input, ...context() });
    expect(replay).toEqual({ ...result, replayed: true });
    for (const changed of [
      { reason: '其他原因' },
      { actor: other },
      { rowVersion: preview.goodsReceipt!.rowVersion + 1 },
    ])
      await expect(undo().execute(f.source.id, { ...input, ...changed })).rejects.toMatchObject({
        code: 'IDEMPOTENCY_KEY_CONFLICT',
      });
    await expect(
      undo().execute(f.source.id, { ...input, idempotencyKey: crypto.randomUUID() }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await successfulReversals(f.receiptId)).toBe(1);
  });

  it('blocked by a live delivery; once that delivery is legally reversed history no longer blocks', async () => {
    const f = await confirmedReceipt();
    const items = await receivedItems(f.receiptId);
    const preview = await undo().preview(f.source.id, root.id);
    expect(await procurement().receiptReverseBlockers(f.receiptId)).toEqual([]);
    const downstream = await deliverAndReverse(f, items[0]!.id);
    expect(downstream.deliveryId).toBeGreaterThan(0);
    // History rows remain, but they must not block the receipt reversal any more.
    const afterDeliveryReverse = await undo().preview(f.source.id, root.id);
    expect(afterDeliveryReverse.eligible).toBe(true);
    await undo().execute(f.source.id, {
      ...context(),
      actor: root,
      ...body(afterDeliveryReverse.goodsReceipt!.rowVersion),
    });
    expect((await rawReceipt(f.receiptId))!.status).toBe('reversed');
    expect(preview.eligible).toBe(true);
  });

  it('a live delivery blocks both the new entry and the old reverse route', async () => {
    const f = await confirmedReceipt();
    const items = await receivedItems(f.receiptId);
    // Create a live delivery (not reversed) consuming the received serial item.
    const contractId = (await env.DB.prepare(
      `INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents,
           owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
         VALUES (?, '收货未撤下游', 'performing', 50000, 50000, ?, ?, '2026-10-01', 1, ?, ?) RETURNING id`,
    )
      .bind(`RD${String(400000000 + seq)}`, root.id, root.id, now, now)
      .first<{ id: number }>())!.id;
    const contractItemId = (await env.DB.prepare(
      `INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot,
           description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
         VALUES (?, 1, ?, 'RD', ?, '在途下游', 1, 50000, 50000, ?, ?) RETURNING id`,
    )
      .bind(contractId, f.productId, `PU-${seq}`, now, now)
      .first<{ id: number }>())!.id;
    await env.DB.prepare(
      `INSERT OR IGNORE INTO organization_unit (id, name, normalized_name, type, created_at, updated_at)
       VALUES (9941, '收货下游客户', '收货下游客户', 'department', ?, ?)`,
    )
      .bind(now, now)
      .run();
    await env.DB.prepare(
      `INSERT INTO asset (source_type, contract_item_id, product_id, brand, brand_normalized, model,
         model_normalized, owner_organization_unit_id, installed_organization_unit_id, quantity,
         lifecycle_status, row_version, created_at, updated_at)
       VALUES ('our_contract', ?, ?, 'RD', 'rd', ?, ?, 9941, 9941, 1, 'planned', 1, ?, ?)`,
    )
      .bind(contractItemId, f.productId, `PU-${seq}`, `pu-${seq}`, now, now)
      .run();
    const delivery = await new DeliveryService(env.DB).createDeliveryOrder(
      {
        contractId,
        shippedDate: '2026-10-09',
        items: [{ contractItemId, inventoryItemId: items[0]!.id, quantity: 1 }],
        idempotencyKey: crypto.randomUUID(),
      },
      { ...opContext(), actorAccountId: root.id },
    );
    const preview = await undo().preview(f.source.id, root.id);
    expect(preview.eligible).toBe(false);
    expect(preview.blockers.map((b) => b.code)).toContain('RECEIPT_EFFECTIVE_DELIVERY_EXISTS');
    await expect(
      undo().execute(f.source.id, {
        ...context(),
        actor: root,
        ...body(preview.goodsReceipt!.rowVersion),
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      procurement().reverseGoodsReceipt(
        f.receiptId,
        {
          reason: '绕过尝试',
          rowVersion: preview.goodsReceipt!.rowVersion,
          idempotencyKey: crypto.randomUUID(),
        },
        { ...opContext(), actorAccountId: root.id },
      ),
    ).rejects.toMatchObject({ code: 'REVERSAL_DEPENDENCY_BLOCK' });
    expect((await rawReceipt(f.receiptId))!.status).toBe('confirmed');
    expect(await successfulReversals(f.receiptId)).toBe(0);
    expect(delivery.id).toBeGreaterThan(0);
  });

  it('active inventory allocation blocks a serial receipt reversal, release unblocks it', async () => {
    const f = await confirmedReceipt();
    const items = await receivedItems(f.receiptId);
    const contractId = (await env.DB.prepare(
      `INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents,
           owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
         VALUES (?, '占用合同', 'performing', 50000, 50000, ?, ?, '2026-10-01', 1, ?, ?) RETURNING id`,
    )
      .bind(`RD${String(500000000 + seq)}`, root.id, root.id, now, now)
      .first<{ id: number }>())!.id;
    const contractItemId = (await env.DB.prepare(
      `INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot,
           description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
         VALUES (?, 1, ?, 'RD', ?, '占用', 1, 50000, 50000, ?, ?) RETURNING id`,
    )
      .bind(contractId, f.productId, `PU-${seq}`, now, now)
      .first<{ id: number }>())!.id;
    const allocationId = (await env.DB.prepare(
      `INSERT INTO supply_allocation (contract_item_id, allocation_source_type, inventory_item_id,
           allocated_quantity, status, created_at, updated_at)
         VALUES (?, 'on_hand_item', ?, 1, 'active', ?, ?) RETURNING id`,
    )
      .bind(contractItemId, items[0]!.id, now, now)
      .first<{ id: number }>())!.id;
    const blocked = await undo().preview(f.source.id, root.id);
    expect(blocked.eligible).toBe(false);
    expect(blocked.blockers.map((b) => b.code)).toContain('RECEIPT_ALLOCATION_EXISTS');
    await env.DB.prepare("UPDATE supply_allocation SET status='released', updated_at=? WHERE id=?")
      .bind(now, allocationId)
      .run();
    const restored = await undo().preview(f.source.id, root.id);
    expect(restored.eligible).toBe(true);
    await undo().execute(f.source.id, {
      ...context(),
      actor: root,
      ...body(restored.goodsReceipt!.rowVersion),
    });
    expect((await rawReceipt(f.receiptId))!.status).toBe('reversed');
  });

  it('a batch receipt is blocked while stock is short or still allocated', async () => {
    const f = await confirmedReceipt('batch');
    const batch = await env.DB.prepare(
      `SELECT ib.id, ib.on_hand_quantity FROM inventory_batch ib
       JOIN goods_receipt_item gri ON gri.id = ib.receipt_item_id
       WHERE gri.goods_receipt_id = ?`,
    )
      .bind(f.receiptId)
      .first<{ id: number; on_hand_quantity: number }>();
    await env.DB.prepare('UPDATE inventory_batch SET on_hand_quantity = 0 WHERE id=?')
      .bind(batch!.id)
      .run();
    const short = await undo().preview(f.source.id, root.id);
    expect(short.eligible).toBe(false);
    expect(short.blockers.map((b) => b.code)).toContain('RECEIPT_BATCH_INSUFFICIENT');
    await env.DB.prepare('UPDATE inventory_batch SET on_hand_quantity = 1 WHERE id=?')
      .bind(batch!.id)
      .run();
    const restored = await undo().preview(f.source.id, root.id);
    expect(restored.eligible).toBe(true);
    await undo().execute(f.source.id, {
      ...context(),
      actor: root,
      ...body(restored.goodsReceipt!.rowVersion),
    });
    expect((await rawReceipt(f.receiptId))!.status).toBe('reversed');
  });

  it.each(['source', 'version', 'downstream'] as const)(
    'transaction rechecks %s after the preview window with no partial write',
    async (change) => {
      const f = await confirmedReceipt();
      const before = await rawReceipt(f.receiptId);
      const db = hookDb(async () => {
        if (change === 'source')
          await env.DB.prepare("UPDATE audit_log SET request_id='tampered' WHERE id=?")
            .bind(f.source.id)
            .run();
        if (change === 'version')
          await env.DB.prepare('UPDATE goods_receipt SET row_version=row_version+1 WHERE id=?')
            .bind(f.receiptId)
            .run();
        if (change === 'downstream') {
          const items = await receivedItems(f.receiptId);
          await env.DB.prepare(
            `INSERT INTO inventory_movement (movement_type, inventory_item_id, quantity,
               from_custody_status, to_custody_status, reference_type, reference_id, created_by_account_id, created_at)
             VALUES ('adjustment', ?, 1, 'company', 'company', 'inventory_adjustment', 1, ?, ?)`,
          )
            .bind(items[0]!.id, root.id, now)
            .run();
        }
      });
      await expect(
        undo(db).execute(f.source.id, { ...context(), actor: root, ...body(2) }),
      ).rejects.toMatchObject({ code: 'REVERSAL_DEPENDENCY_BLOCK' });
      expect((await rawReceipt(f.receiptId))!.status).toBe(before!.status);
      expect(await successfulReversals(f.receiptId)).toBe(0);
    },
  );

  it.each(['inspect', 'precheck', 'transaction'] as const)(
    'same-input retry replays a competing success in %s window',
    async (window) => {
      const f = await confirmedReceipt();
      const input = { ...context(), actor: root, ...body(2) };
      let first: Awaited<ReturnType<ProcurementUndoService['execute']>> | undefined;
      let db = env.DB;
      if (window === 'inspect') {
        const original = GoodsReceiptUndoRepository.prototype.byKey;
        vi.spyOn(GoodsReceiptUndoRepository.prototype, 'byKey').mockImplementationOnce(
          async function (key) {
            const missing = await original.call(this, key);
            first = await undo().execute(f.source.id, input);
            return missing;
          },
        );
      } else if (window === 'precheck') {
        const original = ProcurementService.prototype.reverseGoodsReceipt;
        vi.spyOn(ProcurementService.prototype, 'reverseGoodsReceipt').mockImplementationOnce(
          async function (receiptId, input2, ctx, undoArg) {
            first = await undo().execute(f.source.id, input);
            return original.call(this, receiptId, input2, ctx, undoArg);
          },
        );
      } else
        db = hookDb(async () => {
          first = await undo().execute(f.source.id, input);
        });
      try {
        const replay = await undo(db).execute(f.source.id, input);
        expect(replay).toEqual({ ...first, replayed: true });
        expect(await successfulReversals(f.receiptId)).toBe(1);
      } finally {
        vi.restoreAllMocks();
      }
    },
  );

  it('entire batch rolls back on audit or write fault', async () => {
    const f = await confirmedReceipt();
    const before = await rawReceipt(f.receiptId);
    await expect(
      undo(hookDb(async () => {}, true)).execute(f.source.id, {
        ...context(),
        actor: root,
        ...body(2),
      }),
    ).rejects.toThrow();
    expect(await rawReceipt(f.receiptId)).toEqual(before);
    expect(await successfulReversals(f.receiptId)).toBe(0);
  });

  it.each(['missing_before', 'row_mismatch', 'actor', 'unsupported'] as const)(
    'rejects invalid source evidence: %s',
    async (kind) => {
      const f = await confirmedReceipt();
      const before = f.source.before_json ? JSON.parse(f.source.before_json) : null;
      const after = JSON.parse(f.source.after_json);
      if (kind === 'missing_before') before.status = 'confirmed';
      if (kind === 'row_mismatch') after.rowVersion += 1;
      if (kind === 'actor') after._audit.actor.accountId = other.id;
      await env.DB.prepare('UPDATE audit_log SET before_json=?,after_json=?,action=? WHERE id=?')
        .bind(
          JSON.stringify(before),
          JSON.stringify(after),
          kind === 'unsupported' ? 'goods_receipt.reverse' : 'goods_receipt.confirm',
          f.source.id,
        )
        .run();
      const preview = await undo().preview(f.source.id, root.id);
      expect(preview.blockers[0]!.code).toBe('SOURCE_EVIDENCE_INVALID');
      await expect(
        undo().execute(f.source.id, { ...context(), actor: root, ...body(2) }),
      ).rejects.toThrow();
      expect((await rawReceipt(f.receiptId))!.status).toBe('confirmed');
    },
  );

  it('refuses a stale preview row version before writing (no partial business write)', async () => {
    const f = await confirmedReceipt();
    await expect(
      undo().execute(f.source.id, { ...context(), actor: root, ...body(99) }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await rawReceipt(f.receiptId))!.status).toBe('confirmed');
    expect(await successfulReversals(f.receiptId)).toBe(0);
  });
});
