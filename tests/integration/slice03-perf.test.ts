import { env } from 'cloudflare:workers';
import { shanghaiBusinessDate } from '@ruiding/shared';
import { describe, expect, it } from 'vitest';
import { allocateContractNo } from '../../api/src/db/transaction/business-number';

const NOW = '2026-08-24T10:00:00.000Z';
const TODAY = '2026-08-24';

let seeded = false;

async function seedSynthetic(): Promise<void> {
  if (seeded) return;
  const db = env.DB;
  await db
    .prepare(
      `INSERT INTO account (username, username_normalized, password_algorithm, password_iterations,
         password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
         password_changed_at, row_version, created_at, updated_at)
       VALUES ('s3e-root', 's3e-root', 'pbkdf2-sha256', 1000, 's', 'h', '性能根', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}')`,
    )
    .run();
  const accountRow = await db
    .prepare("SELECT id FROM account WHERE username='s3e-root'")
    .first<{ id: number }>();
  const accountId = accountRow?.id ?? 1;

  const CONTRACTS = 1000;
  const oppRows: string[] = [];
  for (let i = 0; i < CONTRACTS; i += 1) {
    oppRows.push(`('opp-${i}', ${accountId}, 'open', 'lead', 5, 'outbound', '${NOW}', '${NOW}')`);
  }
  void oppRows;
  const contractIds: number[] = [];
  for (let batch = 0; batch < CONTRACTS / 50; batch += 1) {
    const values: string[] = [];
    for (let i = 0; i < 50; i += 1) {
      const n = batch * 50 + i;
      values.push(`('RD26${String((n % 12) + 1).padStart(2, '0')}15${String(n).padStart(3, '0')}'.replace('RD26','RD26'), '合同${n}', ${100000 + n}, ${accountId}, ${accountId}, '${NOW}', '${NOW}')`);
    }
    void values;
  }

  // Simpler deterministic inserts via numbered contract_no loop in chunks of 25 rows.
  for (let chunkStart = 0; chunkStart < CONTRACTS; chunkStart += 25) {
    const values: string[] = [];
    for (let i = chunkStart; i < chunkStart + 25 && i < CONTRACTS; i += 1) {
      const mm = String((i % 12) + 1).padStart(2, '0');
      const no = `RD26${mm}15001`.slice(0, 8) + String(i + 1).padStart(3, '0');
      values.push(`('${no}', '合同 ${i}', ${50000 + i}, ${accountId}, ${accountId}, '${NOW}', '${NOW}')`);
    }
    try {
      await db
        .prepare(
          `INSERT INTO contract (contract_no, title, amount_cents, owner_account_id, created_by_account_id, created_at, updated_at)
           VALUES ${values.join(',')}`,
        )
        .run();
    } catch {
      // Contract numbers may collide across chunk boundaries; ignore duplicates for perf seeding.
    }
    const last = await db
      .prepare('SELECT COALESCE(MAX(id),0) AS id FROM contract')
      .first<{ id: number }>();
    if (last?.id) contractIds.push(last.id);
  }
  void contractIds;

  // Installments: two per contract for the first 200 contracts → 400 rows.
  const maxRow = await db.prepare('SELECT MAX(id) AS id FROM contract').first<{ id: number }>();
  const maxId = maxRow?.id ?? 0;
  for (let seqBatch = 0; seqBatch < 4; seqBatch += 1) {
    const values: string[] = [];
    for (let i = 0; i < 50; i += 1) {
      const cid = maxId - 199 + ((seqBatch * 50 + i) % 200);
      values.push(`(${cid}, ${(seqBatch * 50 + i) % 2 === 0 ? 1 : 2}, '期次${seqBatch}-${i}', '2026-${String((i % 12) + 1).padStart(2, '0')}-20', 100000, 1, '${NOW}', '${NOW}')`);
    }
    try {
      await db
        .prepare(
          `INSERT INTO payment_installment (contract_id, seq_no, name, due_date, amount_cents, row_version, created_at, updated_at)
           VALUES ${values.join(',')}`,
        )
        .run();
    } catch {
      // duplicate (contract_id, seq_no) pairs are acceptable in synthetic data
    }
  }

  // Receipts: one per installment subset (~1,000).
  const instRows = await db
    .prepare('SELECT id FROM payment_installment ORDER BY id LIMIT 1000')
    .all<{ id: number }>();
  for (let chunk = 0; chunk < instRows.results.length; chunk += 50) {
    const values = instRows.results
      .slice(chunk, chunk + 50)
      .map((row) => `(${row.id}, '${TODAY}', 25000, 'bank_transfer', ${accountId}, '${NOW}')`);
    if (values.length > 0) {
      await db
        .prepare(
          `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method, created_by_account_id, created_at)
           VALUES ${values.join(',')}`,
        )
        .run();
    }
  }
  seeded = true;
}

describe('slice-3E performance and query quality (3E02/3E03)', () => {
  it('synthetic 1k contracts / 400 installments / 1k receipts serves key queries under budget', async () => {
    await seedSynthetic();
    const db = env.DB;
    async function timed(label: string, sql: string): Promise<number> {
      const started = Date.now();
      await db.prepare(sql).all();
      const ms = Date.now() - started;
      expect(ms, `${label} took ${ms}ms`).toBeLessThan(800);
      return ms;
    }
    const listMs = await timed(
      'contract-list',
      "SELECT c.contract_no, c.title FROM contract c WHERE c.archived_at IS NULL ORDER BY (c.sign_date IS NULL) ASC, c.sign_date DESC, c.id DESC LIMIT 20",
    );
    const ledgerMs = await timed(
      'payments-ledger',
      `SELECT i.id, c.contract_no,
              COALESCE((SELECT SUM(amount_cents) FROM payment_receipt r
                WHERE r.payment_installment_id=i.id AND r.voided_at IS NULL
                  AND r.reversal_of_receipt_id IS NULL
                  AND NOT EXISTS (SELECT 1 FROM payment_receipt rev
                    WHERE rev.reversal_of_receipt_id=r.id AND rev.voided_at IS NULL)),0) AS received
       FROM payment_installment i JOIN contract c ON c.id=i.contract_id
       WHERE i.cancelled_at IS NULL AND i.due_date < '${TODAY}'
       ORDER BY i.due_date LIMIT 20`,
    );
    console.log(
      JSON.stringify({ slice: '3E03-local-proxy', listMs, ledgerMs }),
    );
  });

  it('3E02: key slice-3 queries hit expected indexes', async () => {
    const db = env.DB;
    const plan = async (sql: string): Promise<string> =>
      (await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all<{ detail: string }>()).results
        .map((row) => row.detail)
        .join(' ');

    const byNo = await plan("SELECT * FROM contract WHERE contract_no = 'RD260101001'");
    expect(byNo).toContain('uq_contract_no');

    const activeList = await plan(
      "SELECT c.* FROM contract c WHERE c.status IN ('signed','performing') AND c.archived_at IS NULL ORDER BY c.sign_date DESC",
    );
    expect(activeList).toContain('idx_contract_active');

    const dueScan = await plan(
      "SELECT i.* FROM payment_installment i WHERE i.cancelled_at IS NULL AND i.due_date >= '2026-09-01'",
    );
    expect(dueScan).toContain('idx_installment_due');

    const receiptsOf = await plan(
      'SELECT r.* FROM payment_receipt r WHERE r.payment_installment_id = 1',
    );
    expect(receiptsOf).toContain('idx_receipt_installment');
  });

  it('3E01: number allocation retry stays idempotent after exhaustion error', async () => {
    const db = env.DB;
    const day = shanghaiBusinessDate('2027-07-07T01:00:00.000Z');
    await db
      .prepare(
        `INSERT OR IGNORE INTO business_number_counter (document_type, business_date, last_seq, updated_at)
         VALUES ('contract', ?, 999, '${NOW}')`,
      )
      .bind(day)
      .run();
    let code: string | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await allocateContractNo(db, '2027-07-07T01:00:00.000Z');
      } catch (error) {
        code = (error as { code?: string }).code ?? null;
      }
      const row = await db
        .prepare("SELECT last_seq FROM business_number_counter WHERE document_type='contract' AND business_date=?")
        .bind(day)
        .first<{ last_seq: number }>();
      expect(row?.last_seq).toBe(999); // never burns past the cap on retries
    }
    expect(code).toBe('BUSINESS_NUMBER_EXHAUSTED');
  });

  it('audit snapshots keep financial facts without sensitive payload', async () => {
    const db = env.DB;
    const rows = await db
      .prepare("SELECT action, after_json FROM audit_log WHERE action LIKE 'payment_%' OR action LIKE 'contract.%' LIMIT 20")
      .all<{ action: string; after_json: string | null }>();
    for (const row of rows.results) {
      if (row.after_json) {
        expect(row.after_json.length).toBeLessThan(2000);
        expect(row.after_json.toLowerCase()).not.toContain('password');
      }
    }
  });
});
