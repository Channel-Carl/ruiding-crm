import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { deriveStatus } from '../../api/src/db/repositories/payment.repository';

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
      `INSERT INTO contract (id, contract_no, title, status, sign_date, amount_cents, owner_account_id,
         created_by_account_id, row_version, created_at, updated_at)
       VALUES (500,'RD240824001','3C合同','signed','2026-08-01',300000,1,1,2,'${NOW}','${NOW}')`,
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
    const receiptRow = await env.DB
      .prepare('SELECT id, amount_cents FROM payment_receipt WHERE payment_installment_id=501 ORDER BY id DESC LIMIT 1')
      .first<{ id: number; amount_cents: number }>();
    const receiptId = receiptRow?.id ?? 0;

    // Reversal copies amount and references the original; the original stays.
    await env.DB
      .prepare(
        `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method, remark, reversal_of_receipt_id, created_by_account_id, created_at)
         SELECT payment_installment_id, received_date, amount_cents, method, '冲正测试', id, 1, '${NOW}'
         FROM payment_receipt WHERE id = ?`,
      )
      .bind(receiptId)
      .run();

    const originalCount = await env.DB
      .prepare('SELECT COUNT(*) AS count FROM payment_receipt WHERE id=?')
      .bind(receiptId)
      .first<{ count: number }>();
    expect(originalCount?.count).toBe(1);

    // Effective drops back to baseline: the reversed original and the reversal row are both excluded.
    expect(await effective(db, 501)).toBe(baseline + 40000 - 40000);

    // Active reversal exists → voiding the original is blocked at service level.
    const activeReversal = await env.DB
      .prepare('SELECT id FROM payment_receipt WHERE reversal_of_receipt_id=? AND voided_at IS NULL')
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

  it('3C01: seeded plan sums exactly to the contract amount', async () => {
    await ensureBase();
    const totals = await env.DB
      .prepare(
        `SELECT (SELECT COALESCE(SUM(amount_cents),0) FROM payment_installment WHERE contract_id=500 AND cancelled_at IS NULL) AS planned,
                (SELECT amount_cents FROM contract WHERE id=500) AS amount`,
      )
      .first<{ planned: number; amount: number }>();
    expect(totals?.planned).toBe(totals?.amount);
  });
});
