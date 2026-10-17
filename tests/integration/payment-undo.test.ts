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
import { ContractService } from '../../api/src/modules/contract/contract.service';
import { ContractUndoService } from '../../api/src/modules/contract/contract-undo.service';
import { PaymentService } from '../../api/src/modules/contract/payment.service';
import { PaymentUndoService } from '../../api/src/modules/contract/payment-undo.service';
import { PaymentUndoRepository } from '../../api/src/db/repositories/payment-undo.repository';
import { PaymentRepository } from '../../api/src/db/repositories/payment.repository';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const now = '2026-10-17T04:00:00.000Z';
const context = () => ({ now, requestId: crypto.randomUUID(), ipHash: null });
let root: AccountRow;
let plain: AccountRow;
let other: AccountRow;
const payments = (db = env.DB) => new PaymentService(db);
const undo = (db = env.DB) => new PaymentUndoService(db);
const contracts = () => new ContractService(env.DB);
const body = (rowVersion: number) => ({
  rowVersion,
  reason: '到款误录，撤回此笔',
  idempotencyKey: crypto.randomUUID(),
});

async function fixture() {
  let contract = await contracts().create({
    ...context(),
    actor: root,
    title: crypto.randomUUID(),
    amountCents: 100,
  });
  contract = await contracts().sign({
    ...context(),
    actor: root,
    id: contract.id,
    rowVersion: contract.rowVersion,
    signDate: '2026-10-17',
  });
  contract = await contracts().startPerformance({
    ...context(),
    actor: root,
    id: contract.id,
    rowVersion: contract.rowVersion,
  });
  const installment = (await payments().listInstallments(contract.id, now)).items[0]!;
  const receipt = await payments().registerReceipt({
    ...context(),
    actor: root,
    installmentId: installment.id,
    amountCents: 100,
    idempotencyKey: crypto.randomUUID(),
  });
  const source = await env.DB.prepare(
    "SELECT id,before_json,after_json FROM audit_log WHERE action='payment_receipt.create' AND entity_id=?",
  )
    .bind(receipt.id)
    .first<{ id: number; before_json: string | null; after_json: string }>();
  return { contract, installment, receipt, source: source! };
}
async function rawReceipt(id: number) {
  return env.DB.prepare('SELECT * FROM payment_receipt WHERE id=?')
    .bind(id)
    .first<Record<string, unknown>>();
}
async function successfulVoids(receiptId: number) {
  const result = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM audit_log WHERE action='payment_receipt.void' AND entity_id=?",
  )
    .bind(receiptId)
    .first<{ n: number }>();
  return result!.n;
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
          ? [...statements, env.DB.prepare('INSERT INTO payment_undo_fault VALUES(1)')]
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

describe('original payment registration undo through audit logs', () => {
  beforeAll(async () => {
    await new SetupService(env.DB).createAdmin({
      ...context(),
      username: 'payment-undo-root',
      displayName: '到款撤回管理员',
      password: 'UndoSecret123!',
      bootstrapToken: 'test',
      expectedToken: 'test',
    });
    root = (await new AccountRepository(env.DB).findByNormalizedUsername('payment-undo-root'))!;
    for (const [username, isAdmin] of [
      ['payment-undo-plain', false],
      ['payment-undo-other', true],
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

  it('routes require current admin and strict request body, preserve original contract route', async () => {
    const { source, contract } = await fixture();
    for (const suffix of ['undo-preview', 'undo']) {
      const input = suffix === 'undo' ? body(contract.rowVersion) : undefined;
      expect((await call(`${source.id}/${suffix}`, undefined, input)).status).toBe(401);
      expect((await call(`${source.id}/${suffix}`, await token(plain), input)).status).toBe(403);
    }
    const cookie = await token(root);
    expect(
      (await call(`${source.id}/undo`, cookie, { ...body(contract.rowVersion), receiptId: 9 }))
        .status,
    ).toBe(422);
    const response = await call(`${source.id}/undo-preview`, cookie);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: { targetStatus: string } }).data.targetStatus).toBe(
      'voided',
    );
    expect((await call(`${source.id}/undo`, cookie, body(contract.rowVersion))).status).toBe(200);
  });

  it('voids exactly once with source audit linked, effective receipts and original facts preserved', async () => {
    const { source, contract, receipt, installment } = await fixture();
    const original = await rawReceipt(receipt.id);
    const beforeContract = await env.DB.prepare('SELECT * FROM contract WHERE id=?')
      .bind(contract.id)
      .first();
    expect((await undo().preview(source.id, root.id)).eligible).toBe(true);
    const input = { ...context(), actor: root, ...body(contract.rowVersion) };
    const result = await undo().execute(source.id, input);
    expect(result).toMatchObject({
      replayed: false,
      sourceAuditLogId: source.id,
      applied: { status: 'voided', receiptId: receipt.id },
    });
    expect(await new PaymentRepository(env.DB).effectiveReceived(installment.id)).toBe(0);
    expect(await rawReceipt(receipt.id)).toEqual({
      ...original,
      voided_at: now,
      voided_by_account_id: root.id,
      void_reason: input.reason,
    });
    expect(
      await env.DB.prepare('SELECT * FROM contract WHERE id=?').bind(contract.id).first(),
    ).toEqual(beforeContract);
    const audit = await new AuditService(env.DB).detail(result.undoAuditLogId);
    expect(audit.diffs.map((diff) => diff.field).sort()).toEqual(['voidReason', 'voidedAt']);
    expect(audit.trace).toMatchObject({
      sourceAuditLogId: source.id,
      sourceAction: 'payment_receipt.create',
      sourceOperationId: JSON.parse(source.after_json)._audit.operationId,
    });
    expect((await new AuditService(env.DB).detail(source.id)).undo).toEqual({
      status: 'processed',
      auditLogId: result.undoAuditLogId,
    });
    expect((await undo().preview(source.id, root.id)).processedAuditLogId).toBe(
      result.undoAuditLogId,
    );
    const replay = await undo().execute(source.id, { ...input, ...context() });
    expect(replay).toEqual({ ...result, replayed: true });
    for (const changed of [
      { reason: '其他原因' },
      { actor: other },
      { rowVersion: contract.rowVersion + 1 },
    ])
      await expect(undo().execute(source.id, { ...input, ...changed })).rejects.toMatchObject({
        code: 'IDEMPOTENCY_KEY_CONFLICT',
      });
    const second = await fixture();
    await expect(
      undo().execute(second.source.id, { ...input, rowVersion: second.contract.rowVersion }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_CONFLICT' });
    await expect(
      undo().execute(source.id, { ...input, idempotencyKey: crypto.randomUUID() }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      payments().reverseReceipt({
        ...context(),
        actor: root,
        receiptId: receipt.id,
        receivedDate: '2026-10-17',
        reason: '再冲正',
      }),
    ).rejects.toThrow();
    expect(await successfulVoids(receipt.id)).toBe(1);
  });

  it('completed is effective downstream; U01 undone completion permits a fresh payment check', async () => {
    const f = await fixture();
    const input = { ...context(), actor: root, ...body(f.contract.rowVersion) };
    const completed = await contracts().complete({
      ...context(),
      actor: root,
      id: f.contract.id,
      rowVersion: f.contract.rowVersion,
      completionNote: '完成',
    });
    expect(
      (await undo().preview(f.source.id, root.id)).blockers.some((b) =>
        b.message.includes('先撤销'),
      ),
    ).toBe(true);
    await expect(undo().execute(f.source.id, input)).rejects.toThrow();
    for (const action of ['voidReceipt', 'reverseReceipt'] as const)
      await expect(
        payments()[action]({
          ...context(),
          actor: root,
          receiptId: f.receipt.id,
          reason: '误录',
          receivedDate: '2026-10-17',
        }),
      ).rejects.toMatchObject({ code: 'CONTRACT_TERMINAL_EDIT_FORBIDDEN' });
    const completion = await env.DB.prepare(
      "SELECT id FROM audit_log WHERE entity_type='contract' AND entity_id=? AND action='contract.complete'",
    )
      .bind(completed.id)
      .first<{ id: number }>();
    const restored = await new ContractUndoService(env.DB).execute(completion!.id, {
      ...context(),
      actor: root,
      ...body(completed.rowVersion),
    });
    const preview = await undo().preview(f.source.id, root.id);
    expect(preview.eligible).toBe(true);
    expect(restored.current.status).toBe('performing');
    await expect(undo().execute(f.source.id, input)).rejects.toMatchObject({ code: 'STALE_WRITE' });
    await undo().execute(f.source.id, { ...input, ...body(preview.contract!.rowVersion) });
  });

  it.each(['cancelled', 'archived'] as const)(
    'blocks %s contracts in new and old reverse entries',
    async (kind) => {
      const f = await fixture();
      await env.DB.prepare(
        kind === 'archived'
          ? 'UPDATE contract SET archived_at=? WHERE id=?'
          : "UPDATE contract SET status='cancelled',cancelled_reason=? WHERE id=?",
      )
        .bind(...(kind === 'archived' ? [now, f.contract.id] : ['测试状态夹具', f.contract.id]))
        .run();
      expect((await undo().preview(f.source.id, root.id)).eligible).toBe(false);
      for (const action of ['voidReceipt', 'reverseReceipt'] as const)
        await expect(
          payments()[action]({
            ...context(),
            actor: root,
            receiptId: f.receipt.id,
            reason: '误录',
            receivedDate: '2026-10-17',
          }),
        ).rejects.toThrow();
      expect((await rawReceipt(f.receipt.id))!.voided_at).toBeNull();
      expect(await successfulVoids(f.receipt.id)).toBe(0);
    },
  );

  it('old void or active reversal blocks audit undo; reversal records cannot be voided to revive original money', async () => {
    for (const kind of ['void', 'reverse']) {
      const f = await fixture();
      if (kind === 'void')
        await payments().voidReceipt({
          ...context(),
          actor: root,
          receiptId: f.receipt.id,
          reason: '已用旧入口',
        });
      else {
        const reversal = await payments().reverseReceipt({
          ...context(),
          actor: root,
          receiptId: f.receipt.id,
          receivedDate: '2026-10-17',
          reason: '已冲正',
        });
        await payments().registerReceipt({
          ...context(),
          actor: root,
          installmentId: f.installment.id,
          amountCents: 100,
          idempotencyKey: crypto.randomUUID(),
        });
        await expect(
          payments().voidReceipt({
            ...context(),
            actor: root,
            receiptId: reversal.id,
            reason: '错误复活',
          }),
        ).rejects.toMatchObject({ code: 'PAYMENT_REVERSAL_INVALID' });
        expect(await new PaymentRepository(env.DB).effectiveReceived(f.installment.id)).toBe(100);
      }
      expect((await undo().preview(f.source.id, root.id)).eligible).toBe(false);
      await expect(
        undo().execute(f.source.id, { ...context(), actor: root, ...body(f.contract.rowVersion) }),
      ).rejects.toThrow();
      expect(await successfulVoids(f.receipt.id)).toBe(kind === 'void' ? 1 : 0);
    }
  });

  it('unrelated later actions are not downstream', async () => {
    const f = await fixture();
    await contracts().create({ ...context(), actor: root, title: '无关合同', amountCents: 7 });
    expect((await undo().preview(f.source.id, root.id)).eligible).toBe(true);
    await undo().execute(f.source.id, {
      ...context(),
      actor: root,
      ...body(f.contract.rowVersion),
    });
  });

  it.each(['missing_trace', 'mismatch', 'actor', 'unsupported'] as const)(
    'rejects invalid source evidence: %s',
    async (kind) => {
      const f = await fixture();
      const a = JSON.parse(f.source.after_json);
      if (kind === 'missing_trace') delete a._audit;
      if (kind === 'mismatch') a.amountCents += 1;
      if (kind === 'actor') a._audit.actor.accountId = other.id;
      await env.DB.prepare('UPDATE audit_log SET after_json=?,action=? WHERE id=?')
        .bind(
          JSON.stringify(a),
          kind === 'unsupported' ? 'payment_receipt.reverse' : 'payment_receipt.create',
          f.source.id,
        )
        .run();
      expect((await undo().preview(f.source.id, root.id)).blockers[0]!.code).toBe(
        'SOURCE_EVIDENCE_INVALID',
      );
      await expect(
        undo().execute(f.source.id, { ...context(), actor: root, ...body(f.contract.rowVersion) }),
      ).rejects.toThrow();
      expect(await successfulVoids(f.receipt.id)).toBe(0);
    },
  );

  it.each(['completion', 'reversal', 'source', 'receipt', 'admin'] as const)(
    'transaction rechecks %s after preview/read window',
    async (change) => {
      const f = await fixture();
      const before = await rawReceipt(f.receipt.id);
      const db = hookDb(async () => {
        if (change === 'completion')
          await contracts().complete({
            ...context(),
            actor: root,
            id: f.contract.id,
            rowVersion: f.contract.rowVersion,
            completionNote: '并发完成',
          });
        if (change === 'reversal')
          await payments().reverseReceipt({
            ...context(),
            actor: root,
            receiptId: f.receipt.id,
            receivedDate: '2026-10-17',
            reason: '并发冲正',
          });
        if (change === 'source')
          await env.DB.prepare("UPDATE audit_log SET request_id='tampered' WHERE id=?")
            .bind(f.source.id)
            .run();
        if (change === 'receipt')
          await env.DB.prepare("UPDATE payment_receipt SET remark='已覆盖' WHERE id=?")
            .bind(f.receipt.id)
            .run();
        if (change === 'admin')
          await env.DB.prepare('UPDATE account SET is_admin=0 WHERE id=?').bind(other.id).run();
      });
      await expect(
        undo(db).execute(f.source.id, {
          ...context(),
          actor: change === 'admin' ? other : root,
          ...body(f.contract.rowVersion),
        }),
      ).rejects.toMatchObject({ code: 'STALE_WRITE' });
      if (change === 'admin')
        await env.DB.prepare('UPDATE account SET is_admin=1 WHERE id=?').bind(other.id).run();
      expect((await rawReceipt(f.receipt.id))!.voided_at).toBe(before!.voided_at);
      expect(await successfulVoids(f.receipt.id)).toBe(0);
    },
  );

  it.each(['voidReceipt', 'reverseReceipt'] as const)(
    'old %s rechecks contract inside batch',
    async (action) => {
      const f = await fixture();
      const db = hookDb(() =>
        contracts().complete({
          ...context(),
          actor: root,
          id: f.contract.id,
          rowVersion: f.contract.rowVersion,
          completionNote: '并发完成',
        }),
      );
      await expect(
        payments(db)[action]({
          ...context(),
          actor: root,
          receiptId: f.receipt.id,
          reason: '并发误录',
          receivedDate: '2026-10-17',
        }),
      ).rejects.toThrow();
      expect((await rawReceipt(f.receipt.id))!.voided_at).toBeNull();
      expect(await new PaymentRepository(env.DB).hasActiveReversal(f.receipt.id)).toBe(false);
    },
  );

  it('entire batch rolls back on audit/write fault', async () => {
    const f = await fixture();
    const before = await rawReceipt(f.receipt.id);
    await expect(
      undo(hookDb(async () => {}, true)).execute(f.source.id, {
        ...context(),
        actor: root,
        ...body(f.contract.rowVersion),
      }),
    ).rejects.toThrow();
    expect(await rawReceipt(f.receipt.id)).toEqual(before);
    expect(await successfulVoids(f.receipt.id)).toBe(0);
  });

  it.each(['inspect', 'void_precheck', 'transaction'] as const)(
    'same-input retry replays a competing success in %s window',
    async (window) => {
      const f = await fixture();
      const input = { ...context(), actor: root, ...body(f.contract.rowVersion) };
      let first: Awaited<ReturnType<PaymentUndoService['execute']>> | undefined;
      let db = env.DB;
      if (window === 'inspect') {
        const original = PaymentUndoRepository.prototype.byKey;
        vi.spyOn(PaymentUndoRepository.prototype, 'byKey').mockImplementationOnce(
          async function (key) {
            const missing = await original.call(this, key);
            first = await undo().execute(f.source.id, input);
            return missing;
          },
        );
      } else if (window === 'void_precheck') {
        const original = PaymentService.prototype.voidReceipt;
        vi.spyOn(PaymentService.prototype, 'voidReceipt').mockImplementationOnce(
          async function (input) {
            first = await undo().execute(f.source.id, { ...context(), actor: root, ...bodySaved });
            return original.call(this, input);
          },
        );
      } else
        db = hookDb(async () => {
          first = await undo().execute(f.source.id, input);
        });
      const bodySaved = {
        rowVersion: input.rowVersion,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
      };
      try {
        const replay = await undo(db).execute(f.source.id, input);
        expect(replay).toEqual({ ...first, replayed: true });
        expect(await successfulVoids(f.receipt.id)).toBe(1);
      } finally {
        vi.restoreAllMocks();
      }
    },
  );
});
