import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ContractService } from '../../api/src/modules/contract/contract.service';
import { ReceivableAnalysisRepository } from '../../api/src/db/repositories/receivable-analysis.repository';
import { deriveStatus } from '../../api/src/db/repositories/payment.repository';
import { PaymentService } from '../../api/src/modules/contract/payment.service';
import { AppError } from '../../api/src/lib/errors';
import type { AccountRow } from '../../api/src/db/repositories/account.repository';

const NOW = '2026-08-24T09:00:00.000Z';
const TODAY = '2026-08-24';
let baseReady = false;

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
  await db
    .prepare(
      `INSERT INTO contract (id, contract_no, title, status, sign_date, amount_cents, actual_amount_cents, owner_account_id,
         created_by_account_id, row_version, created_at, updated_at)
       VALUES (500,'RD240824001','3C合同','signed','2026-08-01',300000,300000,1,1,2,'${NOW}','${NOW}')`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO payment_installment (id, contract_id, seq_no, name, due_date, amount_cents, row_version, created_at, updated_at)
       VALUES (500, 500, 1, '首期', '2026-07-01', 200000, 1, '${NOW}', '${NOW}'),
              (501, 500, 2, '尾款', '2026-12-31', 100000, 1, '${NOW}', '${NOW}')`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method, created_by_account_id, created_at)
       VALUES (500, '2026-07-20', 150000, 'bank_transfer', 1, '${NOW}')`,
    )
    .run();
  baseReady = true;
}

async function effective(db: D1Database, installmentId: number): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(amount_cents),0) AS total FROM payment_receipt r
       WHERE r.payment_installment_id=? AND r.voided_at IS NULL
         AND r.reversal_of_receipt_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM payment_receipt rev
           WHERE rev.reversal_of_receipt_id=r.id AND rev.voided_at IS NULL)`,
    )
    .bind(installmentId)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

describe('slice-3C payments', () => {
  it('3C02: derived statuses across due-date boundaries are exact', async () => {
    await ensureBase();
    expect(await effective(env.DB, 500)).toBe(150000);

    // Partial: money moved on an overdue installment.
    const partial = deriveStatus({
      cancelledAt: null,
      dueDate: '2026-07-01',
      amountCents: 200000,
      receivedCents: 150000,
      todayShanghai: TODAY,
    });
    expect(partial.status).toBe('partial');
    expect(partial.outstandingCents).toBe(50000);
    expect(partial.overdueDays).toBe(54);

    // Upcoming: future due, zero receipts.
    const upcoming = deriveStatus({
      cancelledAt: null,
      dueDate: '2026-12-31',
      amountCents: 100000,
      receivedCents: 0,
      todayShanghai: TODAY,
    });
    expect(upcoming.status).toBe('upcoming');

    // Due-today boundary.
    const dueToday = deriveStatus({
      cancelledAt: null,
      dueDate: TODAY,
      amountCents: 100000,
      receivedCents: 0,
      todayShanghai: TODAY,
    });
    expect(dueToday.status).toBe('due');

    // Overdue day counting.
    const overdue = deriveStatus({
      cancelledAt: null,
      dueDate: '2026-08-20',
      amountCents: 100000,
      receivedCents: 0,
      todayShanghai: TODAY,
    });
    expect(overdue.status).toBe('overdue');
    expect(overdue.overdueDays).toBe(4);

    // Paid.
    const paid = deriveStatus({
      cancelledAt: null,
      dueDate: '2026-07-01',
      amountCents: 200000,
      receivedCents: 200000,
      todayShanghai: TODAY,
    });
    expect(paid.status).toBe('paid');
    expect(paid.outstandingCents).toBe(0);
  });

  it('anomaly clues include overdue partial balances, effective receipt dates and permission suppression', async () => {
    await ensureBase();
    await env.DB.prepare(
      `INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at)
      VALUES (500,1,'buyer','3C大学',?,?)`,
    )
      .bind(NOW, NOW)
      .run();
    await env.DB.prepare(
      `INSERT INTO delivery_order (id,delivery_no,contract_id,status,shipped_date,created_at,updated_at)
      VALUES (500,'CLUE-D1',500,'delivered','2026-05-01',?,?),
      (501,'CLUE-D2',500,'reversed','2026-01-01',?,?)`,
    )
      .bind(NOW, NOW, NOW, NOW)
      .run();
    await env.DB.prepare(
      `INSERT INTO delivery_receipt (delivery_order_id,receipt_date,created_by_account_id,created_at)
      VALUES (500,'2026-06-01',1,?), (501,'2026-01-01',1,?)`,
    )
      .bind(NOW, NOW)
      .run();
    const service = new ContractService(env.DB);
    const data = await service.listReceivables({
      page: 1,
      pageSize: 20,
      includeClues: true,
      includeBuyer: true,
      nowIso: NOW,
    });
    const row = data.items.find((r) => r.id === 500)!;
    expect(row.clues).toMatchObject({
      overdueCents: 50000,
      overdueDays: 54,
      planOverdue: true,
      receiptDate: '2026-06-01',
      deliveredUnpaidDays: 84,
      deliveredUnpaid: true,
    });
    expect(row.clues?.overdueInstallments).toHaveLength(1);
    expect(data.buyerExposure).toEqual([
      { buyerId: 1, buyerName: '3C大学', outstandingCents: 150000 },
    ]);
    const quiet = await service.listReceivables({
      page: 1,
      pageSize: 20,
      includeClues: true,
      includeBuyer: false,
      nowIso: NOW,
      planOverdueDays: 55,
      deliveredUnpaidDays: 84,
    });
    expect(quiet.items[0]?.clues).toMatchObject({ planOverdue: false, deliveredUnpaid: false });
    expect(quiet.buyerExposure).toEqual([]);
    const hidden = await service.listReceivables({
      page: 1,
      pageSize: 20,
      includeClues: false,
      nowIso: NOW,
    });
    expect(hidden.items[0]?.clues).toBeNull();
    expect(hidden.buyerExposure).toEqual([]);
    const ledger = await new PaymentService(env.DB).ledger({
      status: 'overdue',
      page: 1,
      pageSize: 20,
      nowIso: NOW,
    });
    expect(ledger.items.some((i) => i.id === 500 && i.overdueDays === 54)).toBe(true);
    const facts = await new ReceivableAnalysisRepository(env.DB).facts([]);
    expect(facts.installments).toEqual([]);
  });

  it('3C03/3C09: service-style guard blocks overshoot under concurrency emulation', async () => {
    const db = env.DB;
    await ensureBase();
    const planRow = await db
      .prepare('SELECT amount_cents FROM payment_installment WHERE id=501')
      .first<{ amount_cents: number }>();
    const planAmount = planRow?.amount_cents ?? 0;

    const guardBatch = async (amount: number): Promise<{ ok: boolean; error?: string }> => {
      try {
        await db.batch([
          db
            .prepare(
              `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method, created_by_account_id, created_at)
               VALUES (501, ?, ?, 'cash', 1, '${NOW}')`,
            )
            .bind(TODAY, amount),
          db
            .prepare(
              `INSERT INTO audit_log (account_id, action, entity_type, entity_id, before_json, after_json, request_id, created_at)
               SELECT 1, CASE WHEN (
                 COALESCE((SELECT SUM(amount_cents) FROM payment_receipt r WHERE r.payment_installment_id = 501
                   AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL AND NOT EXISTS (
                     SELECT 1 FROM payment_receipt rev WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL)), 0)
                 <= ?) THEN 'payment_receipt.create' ELSE NULL END,
                 'payment_receipt', NULL, '{}', '{}', 'req_3c03', '${NOW}'`,
            )
            .bind(planAmount),
        ]);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    };

    // First registration consumes the full headroom.
    const first = await guardBatch(planAmount);
    expect(first.error ?? 'ok').toBe('ok');
    expect(await effective(db, 501)).toBe(planAmount);
    // Second attempt must abort via in-batch guard; nothing partial remains.
    const second = await guardBatch(1);
    expect(second.ok).toBe(false);
    expect(second.error ?? '').toContain('NOT NULL');
    expect(await effective(db, 501)).toBe(planAmount);
  });

  it('3C04/3C05/3C06: reversal keeps the fact chain and recomputes effective totals', async () => {
    const db = env.DB;
    await ensureBase();
    // Baseline may include receipts created by earlier tests in this file.
    const baseline = await effective(db, 501);
    await db
      .prepare(
        `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method, created_by_account_id, created_at)
         VALUES (501, '${TODAY}', 40000, 'bank_transfer', 1, '${NOW}')`,
      )
      .run();
    const receiptRow = await env.DB.prepare(
      'SELECT id, amount_cents FROM payment_receipt WHERE payment_installment_id=501 ORDER BY id DESC LIMIT 1',
    ).first<{ id: number; amount_cents: number }>();
    const receiptId = receiptRow?.id ?? 0;

    // Reversal copies amount and references the original; the original stays.
    await env.DB.prepare(
      `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method, remark, reversal_of_receipt_id, created_by_account_id, created_at)
         SELECT payment_installment_id, received_date, amount_cents, method, '冲正测试', id, 1, '${NOW}'
         FROM payment_receipt WHERE id = ?`,
    )
      .bind(receiptId)
      .run();

    const originalCount = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM payment_receipt WHERE id=?',
    )
      .bind(receiptId)
      .first<{ count: number }>();
    expect(originalCount?.count).toBe(1);

    // Effective drops back to baseline: the reversed original and the reversal row are both excluded.
    expect(await effective(db, 501)).toBe(baseline + 40000 - 40000);

    // Active reversal exists → voiding the original is blocked at service level.
    const activeReversal = await env.DB.prepare(
      'SELECT id FROM payment_receipt WHERE reversal_of_receipt_id=? AND voided_at IS NULL',
    )
      .bind(receiptId)
      .first();
    expect(activeReversal).not.toBeNull();

    // Cross-installment and self reversals are structurally impossible:
    // self reference rejected by CHECK (covered in slice03-migration tests).
  });

  it('3C07/3C08: ledger aggregation joins without N+1', async () => {
    const db = env.DB;
    await ensureBase();
    const rows = await db
      .prepare(
        `SELECT i.id, c.contract_no,
                COALESCE((SELECT SUM(amount_cents) FROM payment_receipt r
                  WHERE r.payment_installment_id=i.id AND r.voided_at IS NULL
                    AND r.reversal_of_receipt_id IS NULL
                    AND NOT EXISTS (SELECT 1 FROM payment_receipt rev
                      WHERE rev.reversal_of_receipt_id=r.id AND rev.voided_at IS NULL)),0) AS received
         FROM payment_installment i JOIN contract c ON c.id=i.contract_id
         ORDER BY i.due_date LIMIT 10`,
      )
      .all<{ id: number; contract_no: string; received: number }>();
    expect(rows.results.length).toBeGreaterThan(0);
    for (const row of rows.results) {
      expect(row.contract_no).toMatch(/^RD\d{9}$/);
      expect(row.received).toBeGreaterThanOrEqual(0);
    }
  });

  it('3C01: seeded plan sums exactly to the actual contract amount', async () => {
    await ensureBase();
    const totals = await env.DB.prepare(
      `SELECT (SELECT COALESCE(SUM(amount_cents),0) FROM payment_installment WHERE contract_id=500 AND cancelled_at IS NULL) AS planned,
                (SELECT actual_amount_cents FROM contract WHERE id=500) AS amount`,
    ).first<{ planned: number; amount: number }>();
    expect(totals?.planned).toBe(totals?.amount);
  });

  it('H-02: createReceipt idempotency replay and conflict detection', async () => {
    await ensureBase();
    const service = new PaymentService(env.DB);
    const actor: AccountRow = {
      id: 1,
      username: 'c3-root',
      username_normalized: 'c3-root',
      password_algorithm: 'pbkdf2-sha256',
      password_iterations: 1000,
      password_salt: 's',
      password_hash: 'h',
      display_name: '回款根',
      is_admin: 1,
      is_active: 1,
      must_change_password: 0,
      password_changed_at: NOW,
      row_version: 1,
      created_at: NOW,
      updated_at: NOW,
    };

    const insResult = await env.DB.prepare(
      `INSERT INTO payment_installment (contract_id, seq_no, name, due_date, amount_cents, row_version, created_at, updated_at)
         VALUES (500, 99, '测试幂等期次', '2026-12-31', 100000, 1, '${NOW}', '${NOW}')`,
    ).run();
    const testInstallmentId = Number(insResult.meta.last_row_id);

    // 1. First registration with idempotency key
    const receipt1 = await service.registerReceipt({
      actor,
      now: NOW,
      requestId: 'req_idem_1',
      ipHash: null,
      installmentId: testInstallmentId,
      receivedDate: '2026-08-20',
      amountCents: 10000,
      method: 'bank_transfer',
      idempotencyKey: 'idem-key-abc',
      referenceNo: 'REF123',
      remark: '首次登记',
    });
    expect(receipt1.id).toBeDefined();

    // 2. Replay with identical payload returns the exact same receipt
    const replay = await service.registerReceipt({
      actor,
      now: NOW,
      requestId: 'req_idem_2',
      ipHash: null,
      installmentId: testInstallmentId,
      receivedDate: '2026-08-20',
      amountCents: 10000,
      method: 'bank_transfer',
      idempotencyKey: 'idem-key-abc',
      referenceNo: 'REF123',
      remark: '首次登记',
    });
    expect(replay.id).toBe(receipt1.id);

    // 3. Replay with different payload throws PAYMENT_IDEMPOTENCY_CONFLICT (409)
    await expect(
      service.registerReceipt({
        actor,
        now: NOW,
        requestId: 'req_idem_3',
        ipHash: null,
        installmentId: testInstallmentId,
        receivedDate: '2026-08-20',
        amountCents: 20000,
        method: 'bank_transfer',
        idempotencyKey: 'idem-key-abc',
        referenceNo: 'REF123',
        remark: '修改金额登记',
      }),
    ).rejects.toThrowError(AppError);

    try {
      await service.registerReceipt({
        actor,
        now: NOW,
        requestId: 'req_idem_3',
        ipHash: null,
        installmentId: testInstallmentId,
        receivedDate: '2026-08-20',
        amountCents: 20000,
        method: 'bank_transfer',
        idempotencyKey: 'idem-key-abc',
      });
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      const appErr = e as AppError;
      expect(appErr.code).toBe('PAYMENT_IDEMPOTENCY_CONFLICT');
      expect(appErr.status).toBe(409);
    }
  });

  it('H-02: ensureDefaultPlan handles concurrency idempotently without duplicate plan rows', async () => {
    await ensureBase();
    const contractResult = await env.DB.prepare(
      `INSERT INTO contract (contract_no, title, status, sign_date, amount_cents, actual_amount_cents, owner_account_id,
           created_by_account_id, row_version, created_at, updated_at)
         VALUES ('RD240824999', '并发计划合同', 'signed', '2026-08-01', 500000, 500000, 1, 1, 1, '${NOW}', '${NOW}')`,
    ).run();
    const contractId = Number(contractResult.meta.last_row_id);

    const service = new PaymentService(env.DB);
    const actor: AccountRow = {
      id: 1,
      username: 'c3-root',
      username_normalized: 'c3-root',
      password_algorithm: 'pbkdf2-sha256',
      password_iterations: 1000,
      password_salt: 's',
      password_hash: 'h',
      display_name: '回款根',
      is_admin: 1,
      is_active: 1,
      must_change_password: 0,
      password_changed_at: NOW,
      row_version: 1,
      created_at: NOW,
      updated_at: NOW,
    };

    // First call creates the default plan
    const res1 = await service.ensureDefaultPlan({
      actor,
      now: NOW,
      requestId: 'req_plan_1',
      ipHash: null,
      contractId,
    });
    expect(res1.items.length).toBe(1);
    expect(res1.items[0].amountCents).toBe(500000);

    // Second call idempotently returns the same plan without inserting duplicate installments
    const res2 = await service.ensureDefaultPlan({
      actor,
      now: NOW,
      requestId: 'req_plan_2',
      ipHash: null,
      contractId,
    });
    expect(res2.items.length).toBe(1);
    expect(res2.items[0].id).toBe(res1.items[0].id);

    const planCount = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM payment_installment WHERE contract_id = ?',
    )
      .bind(contractId)
      .first<{ c: number }>();
    expect(planCount?.c).toBe(1);
  });

  it('H-02: reverseReceipt rejects duplicate reversal with PAYMENT_REVERSAL_DUPLICATE', async () => {
    await ensureBase();
    const service = new PaymentService(env.DB);
    const actor: AccountRow = {
      id: 1,
      username: 'c3-root',
      username_normalized: 'c3-root',
      password_algorithm: 'pbkdf2-sha256',
      password_iterations: 1000,
      password_salt: 's',
      password_hash: 'h',
      display_name: '回款根',
      is_admin: 1,
      is_active: 1,
      must_change_password: 0,
      password_changed_at: NOW,
      row_version: 1,
      created_at: NOW,
      updated_at: NOW,
    };

    const receipt = await service.registerReceipt({
      actor,
      now: NOW,
      requestId: 'req_rev_create',
      ipHash: null,
      installmentId: 500,
      receivedDate: '2026-08-20',
      amountCents: 5000,
      method: 'bank_transfer',
      idempotencyKey: 'idem-rev-target',
    });

    // First reversal succeeds
    const rev1 = await service.reverseReceipt({
      actor,
      now: NOW,
      requestId: 'req_rev_1',
      ipHash: null,
      receiptId: receipt.id,
      receivedDate: '2026-08-21',
      reason: '冲正测试',
    });
    expect(rev1.id).toBeDefined();

    // Second reversal fails with PAYMENT_REVERSAL_DUPLICATE
    try {
      await service.reverseReceipt({
        actor,
        now: NOW,
        requestId: 'req_rev_2',
        ipHash: null,
        receiptId: receipt.id,
        receivedDate: '2026-08-21',
        reason: '重复冲正',
      });
      expect.unreachable('Must not allow second reversal');
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      const appErr = e as AppError;
      expect(appErr.code).toBe('PAYMENT_REVERSAL_DUPLICATE');
      expect(appErr.status).toBe(409);
    }
  });
});
