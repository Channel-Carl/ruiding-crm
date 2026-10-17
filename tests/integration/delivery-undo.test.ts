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
import { DeliveryService } from '../../api/src/modules/delivery/delivery.service';
import { DeliveryUndoService } from '../../api/src/modules/delivery/delivery-undo.service';
import { DeliveryUndoRepository } from '../../api/src/db/repositories/delivery-undo.repository';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const now = '2026-10-17T05:00:00.000Z';
const context = () => ({ now, requestId: crypto.randomUUID(), ipHash: null });
let root: AccountRow;
let plain: AccountRow;
let other: AccountRow;
const deliveries = (db = env.DB) => new DeliveryService(db);
const undo = (db = env.DB) => new DeliveryUndoService(db);
const body = (rowVersion: number) => ({
  rowVersion,
  reason: '发货误录，撤回此单',
  idempotencyKey: crypto.randomUUID(),
});

let seq = 0;
async function fixture() {
  seq += 1;
  await env.DB.prepare(
    `INSERT OR IGNORE INTO organization_unit (id, name, normalized_name, type, created_at, updated_at)
     VALUES (9941, '撤销测试客户', '撤销测试客户', 'department', ?, ?)`,
  )
    .bind(now, now)
    .run();
  const productId = (await env.DB.prepare(
    `INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category,
         inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
       VALUES ('RD', 'rd', ?, ?, '撤销测试仪', 'chromatograph', 'serial', '台', 1, 1, 1, ?, ?)
       RETURNING id`,
  )
    .bind(`M-${seq}`, `m-${seq}`, now, now)
    .first<{ id: number }>())!.id;
  const contractId = (await env.DB.prepare(
    `INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents,
         owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
       VALUES (?, '发货撤回测试合同', 'performing', 5000000, 5000000, ?, ?, '2026-10-01', 1, ?, ?)
       RETURNING id`,
  )
    .bind(`RD${String(200000000 + seq)}`, root.id, root.id, now, now)
    .first<{ id: number }>())!.id;
  const itemId = (await env.DB.prepare(
    `INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot,
         description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
       VALUES (?, 1, ?, 'RD', ?, '高效色谱仪', 1, 5000000, 5000000, ?, ?)
       RETURNING id`,
  )
    .bind(contractId, productId, `M-${seq}`, now, now)
    .first<{ id: number }>())!.id;
  const assetId = (await env.DB.prepare(
    `INSERT INTO asset (source_type, contract_item_id, product_id, brand, brand_normalized, model,
         model_normalized, serial_no, serial_no_normalized, owner_organization_unit_id,
         installed_organization_unit_id, quantity, lifecycle_status, row_version, created_at, updated_at)
       VALUES ('our_contract', ?, ?, 'RD', 'rd', ?, ?, ?, ?, 9941, 9941, 1, 'planned', 1, ?, ?)
       RETURNING id`,
  )
    .bind(itemId, productId, `M-${seq}`, `m-${seq}`, `SN-${seq}`, `sn-${seq}`, now, now)
    .first<{ id: number }>())!.id;
  const created = await deliveries().createDeliveryOrder(
    {
      contractId,
      shippedDate: '2026-10-05',
      items: [{ contractItemId: itemId, targetAssetId: assetId, quantity: 1 }],
      idempotencyKey: crypto.randomUUID(),
    },
    { ...context(), actorAccountId: root.id, operationId: crypto.randomUUID() },
  );
  const source = await env.DB.prepare(
    `SELECT id,before_json,after_json FROM audit_log
     WHERE action='delivery_order.created' AND entity_id=?`,
  )
    .bind(created.id)
    .first<{ id: number; before_json: string | null; after_json: string }>();
  const deliveryItem = (await env.DB.prepare(
    `SELECT id FROM delivery_item WHERE delivery_order_id=?`,
  )
    .bind(created.id)
    .first<{ id: number }>())!.id;
  return { contractId, itemId, assetId, deliveryId: created.id, deliveryItem, source: source! };
}

async function rawDelivery(id: number) {
  return env.DB.prepare('SELECT * FROM delivery_order WHERE id=?')
    .bind(id)
    .first<Record<string, unknown>>();
}
async function rawAsset(id: number) {
  return env.DB.prepare('SELECT * FROM asset WHERE id=?').bind(id).first<Record<string, unknown>>();
}
async function successfulReversals(deliveryId: number) {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM audit_log WHERE action='delivery_order.reversed' AND entity_id=?",
  )
    .bind(deliveryId)
    .first<{ n: number }>();
  return row!.n;
}
async function addDownstreamReceipt(deliveryId: number, accountId: number) {
  const receipt = await env.DB.prepare(
    `INSERT INTO delivery_receipt (delivery_order_id, receipt_date, recipient_sign_name, created_by_account_id, created_at)
     VALUES (?, '2026-10-06', '收件人', ?, ?) RETURNING id`,
  )
    .bind(deliveryId, accountId, now)
    .first<{ id: number }>();
  return receipt!.id;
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
          ? [...statements, env.DB.prepare('INSERT INTO delivery_undo_fault VALUES(1)')]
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

describe('delivery reversal through audit logs', () => {
  beforeAll(async () => {
    await new SetupService(env.DB).createAdmin({
      ...context(),
      username: 'delivery-undo-root',
      displayName: '发货撤回管理员',
      password: 'UndoSecret123!',
      bootstrapToken: 'test',
      expectedToken: 'test',
    });
    root = (await new AccountRepository(env.DB).findByNormalizedUsername('delivery-undo-root'))!;
    for (const [username, isAdmin] of [
      ['delivery-undo-plain', false],
      ['delivery-undo-other', true],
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

  it('routes require current admin and a strict body; source identity is preserved', async () => {
    const f = await fixture();
    for (const suffix of ['undo-preview', 'undo']) {
      const input = suffix === 'undo' ? body(1) : undefined;
      expect((await call(`${f.source.id}/${suffix}`, undefined, input)).status).toBe(401);
      expect((await call(`${f.source.id}/${suffix}`, await token(plain), input)).status).toBe(403);
    }
    const cookie = await token(root);
    expect((await call(`${f.source.id}/undo`, cookie, { ...body(1), deliveryId: 9 })).status).toBe(
      422,
    );
    const preview = await call(`${f.source.id}/undo-preview`, cookie);
    expect(preview.status).toBe(200);
    const data = ((await preview.json()) as { data: { targetStatus: string; eligible: boolean } })
      .data;
    expect(data.targetStatus).toBe('reversed');
    expect(data.eligible).toBe(true);
  });

  it('withdraws exactly once, restores this delivery effect and links the source audit', async () => {
    const f = await fixture();
    const original = await rawDelivery(f.deliveryId);
    const assetBefore = await rawAsset(f.assetId);
    const beforePreview = await undo().preview(f.source.id, root.id);
    expect(beforePreview.eligible).toBe(true);
    expect(beforePreview.delivery).toMatchObject({ id: f.deliveryId, status: 'shipped' });
    const input = { ...context(), actor: root, ...body(beforePreview.delivery!.rowVersion) };
    const result = await undo().execute(f.source.id, input);
    expect(result).toMatchObject({
      replayed: false,
      sourceAuditLogId: f.source.id,
      applied: { status: 'reversed', deliveryId: f.deliveryId },
    });
    const after = await rawDelivery(f.deliveryId);
    expect(after!.status).toBe('reversed');
    expect(after!.row_version).toBe(Number(original!.row_version) + 1);
    const assetAfter = await rawAsset(f.assetId);
    expect(assetAfter!.lifecycle_status).toBe('planned');
    expect(assetAfter!.delivery_date).toBeNull();
    // New-style delivery keeps the serial number on the planned placeholder.
    expect(assetAfter!.serial_no).toBe(assetBefore!.serial_no);
    expect(
      await env.DB.prepare('SELECT COUNT(*) AS n FROM delivery_reversal WHERE delivery_order_id=?')
        .bind(f.deliveryId)
        .first<{ n: number }>(),
    ).toEqual({ n: 1 });
    const audit = await new AuditService(env.DB).detail(result.undoAuditLogId);
    expect(audit.trace).toMatchObject({
      sourceAuditLogId: f.source.id,
      sourceAction: 'delivery_order.created',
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
      { rowVersion: beforePreview.delivery!.rowVersion + 1 },
    ])
      await expect(undo().execute(f.source.id, { ...input, ...changed })).rejects.toMatchObject({
        code: 'IDEMPOTENCY_KEY_CONFLICT',
      });
    await expect(
      undo().execute(f.source.id, { ...input, idempotencyKey: crypto.randomUUID() }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await successfulReversals(f.deliveryId)).toBe(1);
  });

  it.each(['signoff', 'install', 'service'] as const)(
    'blocks effective downstream (%s) in new and old entries',
    async (kind) => {
      const f = await fixture();
      if (kind === 'signoff') await addDownstreamReceipt(f.deliveryId, root.id);
      if (kind === 'install')
        await env.DB.prepare("UPDATE asset SET install_date='2026-10-07' WHERE id=?")
          .bind(f.assetId)
          .run();
      if (kind === 'service')
        await env.DB.prepare(
          `INSERT INTO service_case (case_no, asset_id, type, status, subject, problem_description,
             owner_account_id, reported_at, created_at, updated_at, row_version)
           VALUES ('SV000000001', ?, 'repair', 'new', '测试售后', '测试', ?, ?, ?, ?, 1)`,
        )
          .bind(f.assetId, root.id, now, now, now)
          .run();
      const preview = await undo().preview(f.source.id, root.id);
      expect(preview.eligible).toBe(false);
      expect(preview.blockers.map((b) => b.code)).toContain(
        kind === 'signoff'
          ? 'DELIVERY_RECEIPT_EXISTS'
          : kind === 'install'
            ? 'DELIVERY_ASSET_INSTALLED_OR_ACCEPTED'
            : 'DELIVERY_ASSET_SERVICE_EXISTS',
      );
      await expect(
        undo().execute(f.source.id, {
          ...context(),
          actor: root,
          ...body(preview.delivery!.rowVersion),
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(
        deliveries().reverseDeliveryOrder(
          f.deliveryId,
          { reason: '绕过尝试', rowVersion: preview.delivery!.rowVersion },
          { ...context(), actorAccountId: root.id, operationId: crypto.randomUUID() },
        ),
      ).rejects.toMatchObject({ code: 'REVERSAL_DEPENDENCY_BLOCK' });
      expect((await rawDelivery(f.deliveryId))!.status).toBe('shipped');
      expect(await successfulReversals(f.deliveryId)).toBe(0);
    },
  );

  it('a manually reversed delivery marks the source processed; cancel invalidates a downstream', async () => {
    const f = await fixture();
    await deliveries().reverseDeliveryOrder(
      f.deliveryId,
      { reason: '手动冲销', rowVersion: 1 },
      { ...context(), actorAccountId: root.id, operationId: crypto.randomUUID() },
    );
    const preview = await undo().preview(f.source.id, root.id);
    expect(preview.eligible).toBe(false);
    expect(preview.processedAuditLogId).not.toBeNull();

    const g = await fixture();
    const caseNo = 'SV000000002';
    await env.DB.prepare(
      `INSERT INTO service_case (case_no, asset_id, type, status, subject, problem_description,
         owner_account_id, reported_at, created_at, updated_at, row_version)
       VALUES (?, ?, 'repair', 'new', '待取消售后', '测试', ?, ?, ?, ?, 1)`,
    )
      .bind(caseNo, g.assetId, root.id, now, now, now)
      .run();
    expect((await undo().preview(g.source.id, root.id)).eligible).toBe(false);
    await env.DB.prepare(
      "UPDATE service_case SET status='cancelled', cancel_reason='误建' WHERE case_no=?",
    )
      .bind(caseNo)
      .run();
    const restored = await undo().preview(g.source.id, root.id);
    expect(restored.eligible).toBe(true);
    await undo().execute(g.source.id, {
      ...context(),
      actor: root,
      ...body(restored.delivery!.rowVersion),
    });
    expect((await rawDelivery(g.deliveryId))!.status).toBe('reversed');
  });

  it.each(['source', 'version', 'downstream'] as const)(
    'transaction rechecks %s after the preview window with no partial write',
    async (change) => {
      const f = await fixture();
      const before = await rawDelivery(f.deliveryId);
      const db = hookDb(async () => {
        if (change === 'source')
          await env.DB.prepare("UPDATE audit_log SET request_id='tampered' WHERE id=?")
            .bind(f.source.id)
            .run();
        if (change === 'version')
          await env.DB.prepare('UPDATE delivery_order SET row_version=row_version+1 WHERE id=?')
            .bind(f.deliveryId)
            .run();
        if (change === 'downstream') await addDownstreamReceipt(f.deliveryId, other.id);
      });
      await expect(
        undo(db).execute(f.source.id, { ...context(), actor: root, ...body(1) }),
      ).rejects.toMatchObject({ code: 'STALE_WRITE' });
      expect((await rawDelivery(f.deliveryId))!.status).toBe(before!.status);
      expect(await successfulReversals(f.deliveryId)).toBe(0);
    },
  );

  it.each(['inspect', 'precheck', 'transaction'] as const)(
    'same-input retry replays a competing success in %s window',
    async (window) => {
      const f = await fixture();
      const input = { ...context(), actor: root, ...body(1) };
      let first: Awaited<ReturnType<DeliveryUndoService['execute']>> | undefined;
      let db = env.DB;
      if (window === 'inspect') {
        const original = DeliveryUndoRepository.prototype.byKey;
        vi.spyOn(DeliveryUndoRepository.prototype, 'byKey').mockImplementationOnce(
          async function (key) {
            const missing = await original.call(this, key);
            first = await undo().execute(f.source.id, input);
            return missing;
          },
        );
      } else if (window === 'precheck') {
        const original = DeliveryService.prototype.reverseDeliveryOrder;
        vi.spyOn(DeliveryService.prototype, 'reverseDeliveryOrder').mockImplementationOnce(
          async function (id, bodyInput, ctx, undoArg) {
            first = await undo().execute(f.source.id, input);
            return original.call(this, id, bodyInput, ctx, undoArg);
          },
        );
      } else
        db = hookDb(async () => {
          first = await undo().execute(f.source.id, input);
        });
      try {
        const replay = await undo(db).execute(f.source.id, input);
        expect(replay).toEqual({ ...first, replayed: true });
        expect(await successfulReversals(f.deliveryId)).toBe(1);
      } finally {
        vi.restoreAllMocks();
      }
    },
  );

  it('entire batch rolls back on audit or write fault', async () => {
    const f = await fixture();
    const before = await rawDelivery(f.deliveryId);
    await expect(
      undo(hookDb(async () => {}, true)).execute(f.source.id, {
        ...context(),
        actor: root,
        ...body(1),
      }),
    ).rejects.toThrow();
    expect(await rawDelivery(f.deliveryId)).toEqual(before);
    expect(await successfulReversals(f.deliveryId)).toBe(0);
  });

  it.each(['missing_trace', 'mismatch', 'actor', 'unsupported'] as const)(
    'rejects invalid source evidence: %s',
    async (kind) => {
      const f = await fixture();
      const a = JSON.parse(f.source.after_json);
      if (kind === 'missing_trace') delete a._audit;
      if (kind === 'mismatch') a.deliveryNo = 'DO-TAMPERED';
      if (kind === 'actor') a._audit.actor.accountId = other.id;
      await env.DB.prepare('UPDATE audit_log SET after_json=?,action=? WHERE id=?')
        .bind(
          JSON.stringify(a),
          kind === 'unsupported' ? 'delivery_order.received' : 'delivery_order.created',
          f.source.id,
        )
        .run();
      const preview = await undo().preview(f.source.id, root.id);
      expect(preview.blockers[0]!.code).toBe('SOURCE_EVIDENCE_INVALID');
      await expect(
        undo().execute(f.source.id, { ...context(), actor: root, ...body(1) }),
      ).rejects.toThrow();
      expect(await successfulReversals(f.deliveryId)).toBe(0);
    },
  );

  it('refuses a stale preview row version before writing (no partial business write)', async () => {
    const f = await fixture();
    await expect(
      undo().execute(f.source.id, { ...context(), actor: root, ...body(99) }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await rawDelivery(f.deliveryId))!.status).toBe('shipped');
    expect(await successfulReversals(f.deliveryId)).toBe(0);
  });
});
