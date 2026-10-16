import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { ContractService } from '../../api/src/modules/contract/contract.service';
import { ContractUndoService } from '../../api/src/modules/contract/contract-undo.service';
import { PaymentService } from '../../api/src/modules/contract/payment.service';
import { SetupService } from '../../api/src/modules/auth/setup.service';
import {
  AccountRepository,
  type AccountRow,
} from '../../api/src/db/repositories/account.repository';
import { AccountService } from '../../api/src/modules/system/account.service';
import { AuditService } from '../../api/src/modules/system/audit.service';
import { auditStatement } from '../../api/src/db/transaction/audit-and-settings';
import {
  contractUndoBoundaryStatements,
  CONTRACT_UNDO_BOUNDARY_KEY,
} from '../../api/src/db/transaction/contract-undo-boundary';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { OrganizationService } from '../../api/src/modules/organization/organization.service';
import { ProductService } from '../../api/src/modules/catalog/product.service';
import { AssetService } from '../../api/src/modules/asset/asset.service';
import { InventoryRepository } from '../../api/src/db/repositories/inventory.repository';
import { DeliveryRepository } from '../../api/src/db/repositories/delivery.repository';
import { MonthlyProfitRepository } from '../../api/src/db/repositories/monthly-profit.repository';
import { ContractMarginService } from '../../api/src/modules/contract/contract-margin.service';

const now = '2026-10-16T12:15:00.000Z';
const context = () => ({ now, requestId: crypto.randomUUID(), ipHash: null });
let root: AccountRow;
let other: AccountRow;
let plain: AccountRow;
const contracts = () => new ContractService(env.DB);
const undo = (db = env.DB) => new ContractUndoService(db);
const request = (rowVersion: number, reason = '误完成，恢复执行') => ({
  rowVersion,
  reason,
  idempotencyKey: crypto.randomUUID(),
});

async function completeFixture(override = false) {
  const service = contracts();
  let contract = await service.create({
    ...context(),
    actor: root,
    title: crypto.randomUUID(),
    amountCents: 100,
  });
  contract = await service.sign({
    ...context(),
    actor: root,
    id: contract.id,
    rowVersion: contract.rowVersion,
    signDate: '2026-10-16',
  });
  contract = await service.startPerformance({
    ...context(),
    actor: root,
    id: contract.id,
    rowVersion: contract.rowVersion,
  });
  const payments = new PaymentService(env.DB);
  const installment = (await payments.listInstallments(contract.id, now)).items[0]!;
  let receiptId: number | null = null;
  if (!override) {
    receiptId = (
      await payments.registerReceipt({
        ...context(),
        actor: root,
        installmentId: installment.id,
        amountCents: 100,
        receivedDate: '2026-10-16',
        method: 'bank_transfer',
        idempotencyKey: crypto.randomUUID(),
      })
    ).id;
  }
  contract = await service.complete({
    ...context(),
    actor: root,
    id: contract.id,
    rowVersion: contract.rowVersion,
    completionNote: '原始完成说明',
    overrideUnmetConditions: override,
  });
  const source = await env.DB.prepare(
    "SELECT id,before_json,after_json FROM audit_log WHERE entity_type='contract' AND entity_id=? AND action IN ('contract.complete','contract.complete_override') ORDER BY id DESC LIMIT 1",
  )
    .bind(contract.id)
    .first<{ id: number; before_json: string; after_json: string }>();
  return { contract, source: source!, receiptId, installmentId: installment.id };
}
function failingDb() {
  return {
    prepare: env.DB.prepare.bind(env.DB),
    batch: (statements: D1PreparedStatement[]) =>
      env.DB.batch([...statements, env.DB.prepare('INSERT INTO undo_fault_table VALUES(1)')]),
  } as unknown as D1Database;
}
function hookDb(callback: () => Promise<unknown>) {
  let injected = false;
  return {
    prepare: env.DB.prepare.bind(env.DB),
    batch: async (statements: D1PreparedStatement[]) => {
      if (!injected) {
        injected = true;
        await callback();
      }
      return env.DB.batch(statements);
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
async function call(path: string, cookie?: string, body?: unknown) {
  const ctx = createExecutionContext(),
    headers = new Headers({ Origin: env.APP_ORIGIN ?? 'https://preview.crm.reading.trade' });
  if (cookie) headers.set('Cookie', cookie);
  if (body) headers.set('Content-Type', 'application/json');
  const r = await worker.fetch(
    new Request(`https://preview.crm.reading.trade/api/v1/system/audit-logs/${path}`, {
      headers,
      method: body ? 'POST' : 'GET',
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return r;
}

describe('U01 controlled contract completion undo', () => {
  beforeAll(async () => {
    await new SetupService(env.DB).createAdmin({
      ...context(),
      username: 'undo-root',
      displayName: '撤销管理员',
      password: 'UndoSecret123!',
      bootstrapToken: 'test',
      expectedToken: 'test',
    });
    root = (await new AccountRepository(env.DB).findByNormalizedUsername('undo-root'))!;
    const second = await new AccountService(env.DB).create({
      ...context(),
      actor: root,
      username: 'undo-other',
      displayName: '另一管理员',
      temporaryPassword: 'UndoOther123!',
      isAdmin: true,
    });
    const normal = await new AccountService(env.DB).create({
      ...context(),
      actor: root,
      username: 'undo-plain',
      displayName: '普通账号',
      temporaryPassword: 'UndoPlain123!',
      isAdmin: false,
    });
    await env.DB.prepare('UPDATE account SET must_change_password=0 WHERE id IN (?,?)')
      .bind(second.id, normal.id)
      .run();
    other = (await new AccountRepository(env.DB).findById(second.id))!;
    plain = (await new AccountRepository(env.DB).findById(normal.id))!;
  });

  it('A01/A04: authenticates both endpoints, denies nonadmins and rejects extra target fields', async () => {
    const { source, contract } = await completeFixture();
    for (const suffix of ['undo-preview', 'undo']) {
      const body = suffix === 'undo' ? request(contract.rowVersion) : undefined;
      expect((await call(`${source.id}/${suffix}`, undefined, body)).status).toBe(401);
      expect((await call(`${source.id}/${suffix}`, await token(plain), body)).status).toBe(403);
    }
    const admin = await token(root);
    expect(
      (
        await call(`${source.id}/undo`, admin, {
          ...request(contract.rowVersion),
          targetStatus: 'cancelled',
        })
      ).status,
    ).toBe(422);
    expect(
      (await call(`${source.id}/undo`, admin, request(contract.rowVersion, '   '))).status,
    ).toBe(422);
    expect(
      (await call(`${source.id}/undo`, admin, request(contract.rowVersion, 'x'.repeat(501))))
        .status,
    ).toBe(422);
    expect((await contracts().get(contract.id)).status).toBe('completed');
  });
  it('A02/A03/A05/A13: undoes ordinary and override sources once with original notes, receipts and source links intact', async () => {
    for (const override of [false, true]) {
      const { source, contract, receiptId } = await completeFixture(override);
      const before = await env.DB.prepare('SELECT * FROM contract WHERE id=?')
        .bind(contract.id)
        .first<Record<string, unknown>>();
      const preview = await undo().preview(source.id, root.id);
      expect(preview.eligible).toBe(true);
      const result = await undo().execute(source.id, {
        ...context(),
        actor: root,
        ...request(contract.rowVersion),
      });
      expect(result.current).toMatchObject({
        status: 'performing',
        rowVersion: contract.rowVersion + 1,
      });
      const after = await env.DB.prepare('SELECT * FROM contract WHERE id=?')
        .bind(contract.id)
        .first<Record<string, unknown>>();
      expect(after).toEqual({
        ...before,
        status: 'performing',
        updated_at: now,
        row_version: contract.rowVersion + 1,
      });
      expect((await contracts().get(contract.id)).derived.receivedTotalCents).toBe(
        override ? 0 : 100,
      );
      if (receiptId)
        expect(
          await env.DB.prepare(
            'SELECT voided_at,reversal_of_receipt_id FROM payment_receipt WHERE id=?',
          )
            .bind(receiptId)
            .first(),
        ).toEqual({ voided_at: null, reversal_of_receipt_id: null });
      const detail = await new AuditService(env.DB).detail(result.undoAuditLogId);
      expect(detail.trace).toMatchObject({
        sourceAuditLogId: source.id,
        sourceOperationId: JSON.parse(source.after_json)._audit.operationId,
      });
      expect(detail.diffs.find((d) => d.field === 'status')).toMatchObject({
        before: 'completed',
        after: 'performing',
      });
      expect(detail.diffs.map(d=>d.field)).toEqual(['status']);
      expect((await new AuditService(env.DB).detail(source.id)).undo).toEqual({
        status: 'processed',
        auditLogId: result.undoAuditLogId,
      });
      expect((await undo().preview(source.id, root.id)).processedAuditLogId).toBe(
        result.undoAuditLogId,
      );
      expect(
        (
          await new AuditService(env.DB).list({
            action: override ? 'contract.complete_override' : 'contract.complete',
            limit: 100,
          })
        ).items.find((r) => r.id === source.id)?.undo?.status,
      ).toBe('processed');
    }
  });
  it('A04/A06: rejects archived/current wrong states, unsupported actions and malformed evidence without repairing logs', async () => {
    const { contract, source } = await completeFixture();
    const archived = await contracts().archive({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: contract.rowVersion,
      restore: false,
      reason: '测试归档',
    });
    expect((await undo().preview(source.id, root.id)).blockers.map((b) => b.code)).toContain(
      'CONTRACT_ARCHIVED',
    );
    await contracts().archive({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: archived.rowVersion,
      restore: true,
      reason: '测试恢复',
    });
    for (const status of ['draft', 'signed', 'performing', 'cancelled']) {
      // Invalid-state fixtures obey the existing DB shape checks; no application correction path added.
      await env.DB.prepare(
        "UPDATE contract SET status=?,sign_date=CASE WHEN ?='draft' THEN NULL ELSE '2026-10-16' END,cancelled_reason=CASE WHEN ?='cancelled' THEN '测试' ELSE NULL END WHERE id=?",
      )
        .bind(status, status, status, contract.id)
        .run();
      expect((await undo().preview(source.id, root.id)).eligible).toBe(false);
    }
    for (const [action, entityType, after] of [
      ['contract.patch', 'contract', {}],
      ['contract.complete', 'asset', {}],
      ['contract.complete', 'contract', { id: contract.id, status: 'completed', rowVersion: 2 }],
    ] as const) {
      const a = auditStatement({
        accountId: root.id,
        action,
        entityType,
        entityId: contract.id,
        after,
        requestId: crypto.randomUUID(),
        ipHash: null,
        createdAt: now,
      });
      const r = await env.DB.prepare(a.sql)
        .bind(...a.params)
        .run();
      const before = await env.DB.prepare('SELECT before_json,after_json FROM audit_log WHERE id=?')
        .bind(r.meta.last_row_id)
        .first();
      expect((await undo().preview(Number(r.meta.last_row_id), root.id)).blockers[0]!.code).toBe(
        'SOURCE_EVIDENCE_INVALID',
      );
      expect(
        await env.DB.prepare('SELECT before_json,after_json FROM audit_log WHERE id=?')
          .bind(r.meta.last_row_id)
          .first(),
      ).toEqual(before);
    }
  });
  it('A06/A08: permits legal archive/restore version growth but rejects state/permission changes inside the consuming batch', async () => {
    const { contract, source } = await completeFixture();
    const archived = await contracts().archive({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: contract.rowVersion,
      restore: false,
      reason: '后续归档',
    });
    const restored = await contracts().archive({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: archived.rowVersion,
      restore: true,
      reason: '撤回归档',
    });
    expect((await undo().preview(source.id, root.id)).eligible).toBe(true);
    await expect(
      undo().execute(source.id, { ...context(), actor: root, ...request(contract.rowVersion) }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    await undo().execute(source.id, { ...context(), actor: root, ...request(restored.rowVersion) });
    const next = await completeFixture();
    const attempt = context();
    const hooked = hookDb(() =>
      contracts().archive({
        ...context(),
        actor: root,
        id: next.contract.id,
        rowVersion: next.contract.rowVersion,
        restore: false,
        reason: '并发归档',
      }),
    );
    await expect(
      undo(hooked).execute(next.source.id, {
        ...attempt,
        actor: root,
        ...request(next.contract.rowVersion),
      }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await contracts().get(next.contract.id)).status).toBe('completed');
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id=?')
        .bind(attempt.requestId)
        .first(),
    ).toBeNull();
    const permission = await completeFixture();
    const demoted = hookDb(() =>
      env.DB.prepare('UPDATE account SET is_admin=0,row_version=row_version+1 WHERE id=?')
        .bind(other.id)
        .run(),
    );
    await expect(
      undo(demoted).execute(permission.source.id, {
        ...context(),
        actor: other,
        ...request(permission.contract.rowVersion),
      }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    await env.DB.prepare('UPDATE account SET is_admin=1 WHERE id=?').bind(other.id).run();
  });
  it('A07/A10: keeps completion cycles distinct and retries report both original applied result and real current status', async () => {
    const first = await completeFixture();
    const body = request(first.contract.rowVersion);
    const result = await undo().execute(first.source.id, { ...context(), actor: root, ...body });
    const completed = await contracts().complete({
      ...context(),
      actor: root,
      id: first.contract.id,
      rowVersion: result.current.rowVersion,
    });
    await expect(
      undo().execute(first.source.id, {
        ...context(),
        actor: root,
        ...request(completed.rowVersion),
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const replay = await undo().execute(first.source.id, { ...context(), actor: root, ...body });
    expect(replay).toMatchObject({
      undoAuditLogId: result.undoAuditLogId,
      replayed: true,
      applied: { status: 'performing', rowVersion: result.applied.rowVersion },
      current: { status: 'completed', rowVersion: completed.rowVersion },
    });
    await expect(
      undo().execute(first.source.id, { ...context(), actor: root, ...body, reason: '不同内容' }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_CONFLICT' });
    await expect(
      undo().execute(first.source.id, { ...context(), actor: other, ...body }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_CONFLICT' });
    const second = await env.DB.prepare(
      "SELECT id FROM audit_log WHERE entity_type='contract' AND entity_id=? AND action='contract.complete' ORDER BY id DESC LIMIT 1",
    )
      .bind(first.contract.id)
      .first<{ id: number }>();
    expect((await undo().preview(second!.id, root.id)).eligible).toBe(true);
    await undo().execute(second!.id, {
      ...context(),
      actor: root,
      ...request(completed.rowVersion),
    });
  });
  it('A09: different admins and keys race for one source; identical-key retries share one result', async () => {
    const { contract, source } = await completeFixture();
    const outcomes = await Promise.allSettled(
      [root, other].map((actor) =>
        undo().execute(source.id, { ...context(), actor, ...request(contract.rowVersion) }),
      ),
    );
    expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await contracts().get(contract.id)).rowVersion).toBe(contract.rowVersion + 1);
    const same = await completeFixture();
    const body = request(same.contract.rowVersion);
    const repeated = await Promise.all(
      [1, 2, 3].map(() => undo().execute(same.source.id, { ...context(), actor: root, ...body })),
    );
    expect(new Set(repeated.map((r) => r.undoAuditLogId)).size).toBe(1);
    expect((await contracts().get(same.contract.id)).rowVersion).toBe(same.contract.rowVersion + 1);
  });
  it('A11: undo and forward completion audit faults roll back state/version and all successful logs', async () => {
    const { contract, source } = await completeFixture();
    const attempt = context();
    await expect(
      undo(failingDb()).execute(source.id, {
        ...attempt,
        actor: root,
        ...request(contract.rowVersion),
      }),
    ).rejects.toThrow();
    expect(await contracts().get(contract.id)).toMatchObject({
      status: 'completed',
      rowVersion: contract.rowVersion,
    });
    expect((await undo().preview(source.id, root.id)).processedAuditLogId).toBeNull();
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id=?')
        .bind(attempt.requestId)
        .first(),
    ).toBeNull();
    const result = await undo().execute(source.id, {
      ...context(),
      actor: root,
      ...request(contract.rowVersion),
    });
    const forward = context();
    await expect(
      new ContractService(failingDb()).complete({
        ...forward,
        actor: root,
        id: contract.id,
        rowVersion: result.current.rowVersion,
      }),
    ).rejects.toThrow();
    expect(await contracts().get(contract.id)).toMatchObject({
      status: 'performing',
      rowVersion: result.current.rowVersion,
    });
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id=?')
        .bind(forward.requestId)
        .first(),
    ).toBeNull();
  });
  it('A05/A14/A15/A16: preserves independent delivery/asset branches, stock and profit, then continues legal business once', async () => {
    const op = () => ({
      ...context(),
      ipHash: 'fake',
      actorAccountId: root.id,
      operationId: crypto.randomUUID(),
    });
    const org = await new OrganizationService(env.DB).create({
      ...context(),
      actor: root,
      type: 'university',
      name: crypto.randomUUID(),
    });
    const product = await new ProductService(env.DB).create({
      ...context(),
      actor: root,
      brand: crypto.randomUUID(),
      model: crypto.randomUUID(),
      inventoryMode: 'batch',
      createsCustomerAsset: false,
    });
    let contract = await contracts().create({
      ...context(),
      actor: root,
      title: '保留业务事实',
      amountCents: 200,
    });
    contract = await contracts().replaceParties({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: contract.rowVersion,
      parties: [{ role: 'end_user', organizationUnitId: org.id, nameSnapshot: org.name }],
    });
    contract = await contracts().replaceItems({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: contract.rowVersion,
      items: [{ seqNo: 1, productId: product.id, quantity: 2, unitPriceCents: 100 }],
    });
    contract = await contracts().sign({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: contract.rowVersion,
      signDate: '2026-10-16',
    });
    contract = await contracts().startPerformance({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: contract.rowVersion,
    });
    const item = contract.items[0]!;
    const asset = await new AssetService(env.DB).create({
      ...context(),
      actor: root,
      sourceType: 'our_contract',
      contractItemId: item.id,
      productId: product.id,
      brand: '原设备',
      model: '仪器',
      ownerOrganizationUnitId: org.id,
      installedOrganizationUnitId: org.id,
    });
    const inventory = new InventoryRepository(env.DB);
    const opening = await inventory.createOpeningBalance(
      {
        productId: product.id,
        inventoryMode: 'batch',
        quantity: 3,
        unitCostCents: 40,
        currency: 'CNY',
        inboundDate: '2026-10-16',
      },
      op(),
    );
    await inventory.confirmOpeningBalance(opening.id, op());
    const delivery = new DeliveryRepository(env.DB);
    const dispatch = (key: string) =>
      delivery.createDeliveryOrder(
        {
          contractId: contract.id,
          shippedDate: '2026-10-16',
          isDirectShip: false,
          idempotencyKey: key,
          items: [{ contractItemId: item.id, quantity: 1 }],
        },
        op(),
      );
    await dispatch(crypto.randomUUID());
    await expect(
      contracts().complete({
        ...context(),
        actor: plain,
        id: contract.id,
        rowVersion: contract.rowVersion,
      }),
    ).rejects.toMatchObject({ code: 'CONTRACT_HAS_EFFECTIVE_RECEIPTS' });
    const installment = (await new PaymentService(env.DB).listInstallments(contract.id, now))
      .items[0]!;
    await new PaymentService(env.DB).registerReceipt({
      ...context(),
      actor: root,
      installmentId: installment.id,
      amountCents: 200,
      receivedDate: '2026-10-16',
      method: 'bank_transfer',
      idempotencyKey: crypto.randomUUID(),
    });
    contract = await contracts().complete({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: contract.rowVersion,
    });
    const source = await env.DB.prepare(
      "SELECT id FROM audit_log WHERE entity_type='contract' AND entity_id=? AND action='contract.complete' ORDER BY id DESC LIMIT 1",
    )
      .bind(contract.id)
      .first<{ id: number }>();
    const facts = async () => ({
      stock: (
        await env.DB.prepare('SELECT * FROM inventory_batch WHERE product_id=?')
          .bind(product.id)
          .all()
      ).results,
      movements: (
        await env.DB.prepare(
          "SELECT * FROM inventory_movement WHERE reference_type='delivery_order' AND reference_id IN (SELECT id FROM delivery_order WHERE contract_id=?)",
        )
          .bind(contract.id)
          .all()
      ).results,
      device: await env.DB.prepare('SELECT * FROM asset WHERE id=?').bind(asset.id).first(),
      receipts: (
        await env.DB.prepare('SELECT * FROM payment_receipt WHERE payment_installment_id=?')
          .bind(installment.id)
          .all()
      ).results,
    });
    const before = await facts();
    const monthBefore = await new MonthlyProfitRepository(env.DB).contracts('2026-10', '2026-10');
    const marginBefore = await new ContractMarginService(env.DB).get(contract.id);
    const body = request(contract.rowVersion);
    const undone = await undo().execute(source!.id, { ...context(), actor: root, ...body });
    expect(await facts()).toEqual(before);
    expect(await new MonthlyProfitRepository(env.DB).contracts('2026-10', '2026-10')).toEqual(
      monthBefore,
    );
    expect(await new ContractMarginService(env.DB).get(contract.id)).toEqual(marginBefore);
    const nextKey = crypto.randomUUID();
    const next = await dispatch(nextKey);
    await dispatch(nextKey);
    expect(
      await env.DB.prepare(
        'SELECT SUM(quantity) AS quantity FROM delivery_item WHERE contract_item_id=?',
      )
        .bind(item.id)
        .first(),
    ).toEqual({ quantity: 2 });
    expect(
      await env.DB.prepare('SELECT on_hand_quantity FROM inventory_batch WHERE product_id=?')
        .bind(product.id)
        .first(),
    ).toEqual({ on_hand_quantity: 1 });
    const replay = await undo().execute(source!.id, { ...context(), actor: root, ...body });
    expect(replay.undoAuditLogId).toBe(undone.undoAuditLogId);
    expect(
      await env.DB.prepare('SELECT COUNT(*) AS count FROM delivery_order WHERE id=?')
        .bind(next.id)
        .first(),
    ).toEqual({ count: 1 });
    expect((await contracts().get(contract.id)).derived.receivedTotalCents).toBe(200);
  });
  it('A06: fixes the environment boundary once and permanently excludes contracts present at enablement', async () => {
    const old = await completeFixture();
    await env.DB.prepare('DELETE FROM system_setting WHERE key=?')
      .bind(CONTRACT_UNDO_BOUNDARY_KEY)
      .run();
    await env.DB.batch(
      contractUndoBoundaryStatements(env.DB, {
        accountId: root.id,
        createdAt: now,
        requestId: crypto.randomUUID(),
        ipHash: null,
      }),
    );
    const boundary = await env.DB.prepare('SELECT value_json FROM system_setting WHERE key=?')
      .bind(CONTRACT_UNDO_BOUNDARY_KEY)
      .first();
    const fresh = await completeFixture();
    await env.DB.batch(
      contractUndoBoundaryStatements(env.DB, {
        accountId: root.id,
        createdAt: '2026-10-17T00:00:00.000Z',
        requestId: crypto.randomUUID(),
        ipHash: null,
      }),
    );
    expect(
      await env.DB.prepare('SELECT value_json FROM system_setting WHERE key=?')
        .bind(CONTRACT_UNDO_BOUNDARY_KEY)
        .first(),
    ).toEqual(boundary);
    expect((await undo().preview(old.source.id, root.id)).blockers.map((b) => b.code)).toContain(
      'HISTORICAL_CONTRACT',
    );
    expect((await undo().preview(fresh.source.id, root.id)).eligible).toBe(true);
  });
});
