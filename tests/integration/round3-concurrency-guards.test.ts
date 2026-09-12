import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { AssetService } from '../../api/src/modules/asset/asset.service';
import { PaymentService } from '../../api/src/modules/contract/payment.service';
import { TaskService } from '../../api/src/modules/work/task.service';
import type { AccountRow } from '../../api/src/db/repositories/account.repository';

const NOW = '2026-08-24T09:00:00.000Z';
const TODAY = '2026-08-24';
let baseReady = false;
let contractSeq = 0;

async function ensureBase(): Promise<void> {
  if (baseReady) return;
  const db = env.DB;
  await db
    .prepare(
      `INSERT INTO account (id, username, username_normalized, password_algorithm, password_iterations,
         password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
         password_changed_at, row_version, created_at, updated_at)
       VALUES (1,'c3-root','c3-root','pbkdf2-sha256',1000,'s','h','回款根',1,1,0,'${NOW}',1,'${NOW}','${NOW}')`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO organization_unit (id, type, name, normalized_name, importance, is_internal, row_version, created_at, updated_at)
       VALUES (1,'university','3C大学','3C大学','normal',0,1,'${NOW}','${NOW}')`,
    )
    .run();
  baseReady = true;
}

async function serviceInput() {
  await ensureBase();
  const actor = (await env.DB.prepare('SELECT * FROM account WHERE id=1').first<AccountRow>())!;
  return { actor, now: NOW, requestId: 'round3-regression', ipHash: null };
}

/** A draft contract with uncancelled, receipt-free installments. */
async function makeDraftContract(amounts: number[]): Promise<{ installmentIds: number[] }> {
  await ensureBase();
  contractSeq += 1;
  const contractId = 9000 + contractSeq;
  const db = env.DB;
  await db
    .prepare(
      `INSERT INTO contract (id, contract_no, title, status, sign_date, amount_cents, owner_account_id,
         created_by_account_id, row_version, created_at, updated_at)
       VALUES (?, ?, '并发回归合同', 'draft', NULL, ?, 1, 1, 1, ?, ?)`,
    )
    .bind(
      contractId,
      `RD24089${String(contractSeq).padStart(4, '0')}`,
      amounts.reduce((a, b) => a + b, 0),
      NOW,
      NOW,
    )
    .run();
  const installmentIds: number[] = [];
  for (let i = 0; i < amounts.length; i += 1) {
    const id = contractId * 100 + i + 1;
    await db
      .prepare(
        `INSERT INTO payment_installment (id, contract_id, seq_no, name, due_date, amount_cents, row_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, '2026-12-31', ?, 1, ?, ?)`,
      )
      .bind(id, contractId, i + 1, `第${i + 1}期`, amounts[i], NOW, NOW)
      .run();
    installmentIds.push(id);
  }
  return { installmentIds };
}

/** Wraps the real D1 binding so a hook can run in the read→batch window. */
function hooked(hook: () => Promise<unknown>): D1Database {
  return {
    prepare: env.DB.prepare.bind(env.DB),
    batch: async (statements: D1PreparedStatement[]) => {
      await hook();
      return env.DB.batch(statements);
    },
  } as D1Database;
}

describe('round3 concurrency guards', () => {
  it('R2: stale asset lifecycle call commits no history and no audit', async () => {
    const input = await serviceInput();
    const asset = await new AssetService(env.DB).create({
      ...input,
      sourceType: 'unknown',
      ownerOrganizationUnitId: 1,
      brand: 'audit',
      model: 'probe',
    });
    const db = hooked(() =>
      env.DB
        .prepare('UPDATE asset SET row_version=row_version+1 WHERE id=?')
        .bind(asset.id)
        .run(),
    );

    await expect(
      new AssetService(db).recordDelivery({
        ...input,
        id: asset.id,
        rowVersion: asset.rowVersion,
        date: TODAY,
      }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });

    const current = await env.DB
      .prepare('SELECT delivery_date FROM asset WHERE id=?')
      .bind(asset.id)
      .first<{ delivery_date: string | null }>();
    const history = await env.DB
      .prepare("SELECT COUNT(*) AS n FROM asset_history WHERE asset_id=? AND event_type='delivery'")
      .bind(asset.id)
      .first<{ n: number }>();
    const audit = await env.DB
      .prepare("SELECT COUNT(*) AS n FROM audit_log WHERE entity_id=? AND action='asset.delivery'")
      .bind(asset.id)
      .first<{ n: number }>();
    expect(current?.delivery_date).toBeNull();
    expect(history?.n).toBe(0);
    expect(audit?.n).toBe(0);
  });

  it('R3: stale task complete is a conflict and leaves no completion audit', async () => {
    const input = await serviceInput();
    const task = await new TaskService(env.DB).createTask({ ...input, title: '并发待办' });
    const db = hooked(() =>
      env.DB.prepare('UPDATE task SET row_version=row_version+1 WHERE id=?').bind(task.id).run(),
    );

    await expect(
      new TaskService(db).complete({ ...input, id: task.id, rowVersion: task.rowVersion }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });

    const row = await env.DB
      .prepare('SELECT status FROM task WHERE id=?')
      .bind(task.id)
      .first<{ status: string }>();
    const audit = await env.DB
      .prepare("SELECT COUNT(*) AS n FROM audit_log WHERE entity_id=? AND action='task.complete'")
      .bind(task.id)
      .first<{ n: number }>();
    expect(row?.status).toBe('pending');
    expect(audit?.n).toBe(0);
  });

  it('R4: receipt is rejected when the installment is cancelled in the batch window', async () => {
    const input = await serviceInput();
    const { installmentIds } = await makeDraftContract([100000, 100000]);
    const [target] = installmentIds;
    const db = hooked(() =>
      new PaymentService(env.DB).cancelInstallment({
        ...input,
        installmentId: target,
        rowVersion: 1,
        reason: '并发取消',
      }),
    );

    await expect(
      new PaymentService(db).registerReceipt({
        ...input,
        installmentId: target,
        receivedDate: TODAY,
        amountCents: 10000,
        idempotencyKey: 'round3-cancel-race',
      }),
    ).rejects.toMatchObject({ code: 'INSTALLMENT_STATUS_CONFLICT' });

    const receipts = await env.DB
      .prepare('SELECT COUNT(*) AS n FROM payment_receipt WHERE payment_installment_id=?')
      .bind(target)
      .first<{ n: number }>();
    expect(receipts?.n).toBe(0);
  });

  it('R4: cancel is rejected when a receipt lands in the batch window', async () => {
    const input = await serviceInput();
    const { installmentIds } = await makeDraftContract([100000]);
    const [target] = installmentIds;
    const db = hooked(() =>
      new PaymentService(env.DB).registerReceipt({
        ...input,
        installmentId: target,
        receivedDate: TODAY,
        amountCents: 10000,
        idempotencyKey: 'round3-register-race',
      }),
    );

    await expect(
      new PaymentService(db).cancelInstallment({
        ...input,
        installmentId: target,
        rowVersion: 1,
        reason: '并发取消',
      }),
    ).rejects.toMatchObject({ code: 'INSTALLMENT_HAS_RECEIPTS' });

    const plan = await env.DB
      .prepare('SELECT cancelled_at FROM payment_installment WHERE id=?')
      .bind(target)
      .first<{ cancelled_at: string | null }>();
    expect(plan?.cancelled_at).toBeNull();
  });
});
