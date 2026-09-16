import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { buildContractNo, buildServiceCaseNo, shanghaiBusinessDate } from '@ruiding/shared';

const NOW = '2026-08-24T06:00:00.000Z';

async function foreignKeyCheck(db: D1Database): Promise<unknown[]> {
  return (await db.prepare('PRAGMA foreign_key_check').all()).results;
}

describe('slice-03 migration verification (3A01)', () => {
  it('upgrades a slice-2 database incrementally and keeps data intact', async () => {
    const incr = env.MIGRATION_INCR;
    await applyD1Migrations(incr, env.TEST_MIGRATIONS_0001);
    await incr
      .prepare(
        `INSERT INTO account (id, username, username_normalized, password_algorithm, password_iterations,
           password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
           password_changed_at, row_version, created_at, updated_at)
         VALUES (801,'s2','s2','pbkdf2-sha256',1000,'s','h','切片二账号',0,1,0,'2026-01-01T00:00:00.000Z',9,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`,
      )
      .run();

    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(1, 2)); // 0002 only
    await incr
      .prepare(
        `INSERT INTO organization_unit (id, type, name, normalized_name, importance, is_internal, row_version, created_at, updated_at)
         VALUES (900, 'university', '升级大学', '升级大学', 'normal', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    await incr
      .prepare(
        `INSERT INTO opportunity (id, title, organization_unit_id, owner_account_id, win_probability, source, created_at, updated_at)
         VALUES (901, '升级前商机', 900, 801, 5, 'outbound', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();

    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(2, 13)); // 0003–0013
    const legacyOpp = await incr
      .prepare('SELECT row_version FROM opportunity WHERE id = 901')
      .first<{ row_version: number }>();
    expect(legacyOprow(legacyOpp)).toBe(1);

    // Seed an existing contract before 0014 so the actual amount backfill is verified.
    await incr
      .prepare(
        `INSERT INTO contract (contract_no, title, amount_cents, owner_account_id, created_by_account_id, created_at, updated_at)
         VALUES ('RD260101001', '增量合同', 100, 801, 801, '${NOW}', '${NOW}')`,
      )
      .run();
    await incr
      .prepare(
        `INSERT INTO account_permission (
          account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id
        ) VALUES (801, 'contract', 1, 1, 0, '${NOW}', 801)`,
      )
      .run();
    const beforeActualAmount = await incr
      .prepare('PRAGMA table_info(contract)')
      .all<{ name: string }>();
    expect(beforeActualAmount.results.map((column) => column.name)).not.toContain(
      'actual_amount_cents',
    );

    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(13, 14)); // 0014
    const migratedContract = await incr
      .prepare(
        `SELECT amount_cents, actual_amount_cents FROM contract WHERE contract_no = 'RD260101001'`,
      )
      .first<{ amount_cents: number; actual_amount_cents: number }>();
    expect(migratedContract).toMatchObject({ amount_cents: 100, actual_amount_cents: 100 });
    await incr
      .prepare(`UPDATE contract SET actual_amount_cents = 250 WHERE contract_no = 'RD260101001'`)
      .run();
    await incr
      .prepare(
        `INSERT INTO payment_installment (
           contract_id, seq_no, name, due_date, amount_cents, row_version, created_at, updated_at
         )
         SELECT id, 1, '合同到款', '2026-12-31', 100, 1, '${NOW}', '${NOW}'
         FROM contract WHERE contract_no = 'RD260101001'`,
      )
      .run();
    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(14, 15)); // 0015
    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(15)); // 0016+
    const migratedInstallment = await incr
      .prepare(
        `SELECT amount_cents, row_version
         FROM payment_installment
         WHERE contract_id = (
           SELECT id FROM contract WHERE contract_no = 'RD260101001'
         ) AND cancelled_at IS NULL`,
      )
      .first<{ amount_cents: number; row_version: number }>();
    // 实际合同额只是独立信息字段，没有任何迁移会改写回款计划。
    expect(migratedInstallment).toEqual({ amount_cents: 100, row_version: 1 });
    const migratedPermissions = await incr
      .prepare(
        `SELECT module, can_view, can_edit, can_archive,
                can_view_contract_amount, can_view_actual_contract_amount,
                can_view_contract_buyer, can_view_payment_status
         FROM account_permission WHERE account_id = 801 ORDER BY module`,
      )
      .all<Record<string, number | string>>();
    expect(migratedPermissions.results).toEqual([
      expect.objectContaining({
        module: 'contract',
        can_view: 1,
        can_edit: 1,
        can_view_contract_amount: 1,
        can_view_actual_contract_amount: 1,
        can_view_contract_buyer: 1,
        can_view_payment_status: 1,
      }),
      expect.objectContaining({
        module: 'payment',
        can_view: 1,
        can_edit: 1,
        can_archive: 0,
      }),
    ]);
    expect(await foreignKeyCheck(incr)).toEqual([]);
  });
});

function legacyOprow(row: { row_version: number } | null): number {
  return row?.row_version ?? -1;
}

describe('slice-03 database constraint rejections (3A03)', () => {
  it('rejects malformed contract numbers and negative amounts', async () => {
    const db = env.DB;
    await seedAccountAndOrg(db);

    const badNumbers = ['RD2608241', 'RD2608240011', 'XX260824001', 'RD26082A001'];
    for (const contractNo of badNumbers) {
      let threw = false;
      try {
        await db
          .prepare(
            `INSERT INTO contract (contract_no, title, amount_cents, owner_account_id, created_by_account_id, created_at, updated_at)
             VALUES (?, '坏编号', 100, 1, 1, '${NOW}', '${NOW}')`,
          )
          .bind(contractNo)
          .run();
      } catch {
        threw = true;
      }
      expect(threw, `expected rejection for ${contractNo}`).toBe(true);
    }

    let threw = false;
    try {
      await db
        .prepare(
          `INSERT INTO contract (contract_no, title, amount_cents, owner_account_id, created_by_account_id, created_at, updated_at)
           VALUES ('RD260824099', '负金额', -1, 1, 1, '${NOW}', '${NOW}')`,
        )
        .run();
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it('rejects bad item rows and duplicate seq', async () => {
    const db = env.DB;
    await seedContract(db);
    const contractId = 1;

    const rejects = [
      `INSERT INTO contract_item (contract_id, seq_no, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
       VALUES (${contractId}, 0, 'B', 'M', 'd', 1, 100, 100, '${NOW}', '${NOW}')`,
      `INSERT INTO contract_item (contract_id, seq_no, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
       VALUES (${contractId}, 1, 'B', 'M', 'd', 0, 100, 100, '${NOW}', '${NOW}')`,
      `INSERT INTO contract_item (contract_id, seq_no, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, warranty_start_rule, specified_warranty_start_date, created_at, updated_at)
       VALUES (${contractId}, 2, 'B', 'M', 'd', 1, 100, 100, 'specified', NULL, '${NOW}', '${NOW}')`,
      `INSERT INTO contract_item (contract_id, seq_no, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, warranty_start_rule, warranty_months, created_at, updated_at)
       VALUES (${contractId}, 3, 'B', 'M', 'd', 1, 100, 100, 'delivery', 999, '${NOW}', '${NOW}')`,
    ];
    for (const sql of rejects) {
      let threw = false;
      try {
        await db.prepare(sql).run();
      } catch {
        threw = true;
      }
      expect(threw, sql.slice(0, 60)).toBe(true);
    }

    await db
      .prepare(
        `INSERT INTO contract_item (contract_id, seq_no, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
         VALUES (${contractId}, 1, 'B', 'M', 'ok', 1, 100, 100, '${NOW}', '${NOW}')`,
      )
      .run();
    let dupThrew = false;
    try {
      await db
        .prepare(
          `INSERT INTO contract_item (contract_id, seq_no, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
           VALUES (${contractId}, 1, 'B', 'M', 'dup', 2, 100, 200, '${NOW}', '${NOW}')`,
        )
        .run();
    } catch {
      dupThrew = true;
    }
    expect(dupThrew).toBe(true);
  });

  it('enforces installment cancel grouping and receipt void grouping / self-reversal', async () => {
    const db = env.DB;
    await seedInstallmentWithReceipt(db);

    const installmentRejects = [
      `UPDATE payment_installment SET cancelled_at = '${NOW}' WHERE id = 1`,
      `UPDATE payment_installment SET cancelled_at = '${NOW}', cancel_reason = '缺人' WHERE id = 1`,
    ];
    for (const sql of installmentRejects) {
      let threw = false;
      try {
        await db.prepare(sql).run();
      } catch {
        threw = true;
      }
      expect(threw).toBe(true);
    }
    const partialOk = await db
      .prepare(
        `UPDATE payment_installment SET cancelled_at = ?, cancelled_by_account_id = 1, cancel_reason = '计划作废' WHERE id = 1`,
      )
      .bind(NOW)
      .run();
    expect(partialOk.meta.changes).toBe(1);

    const receiptRejects = [
      `UPDATE payment_receipt SET voided_at = '${NOW}' WHERE id = 1`,
      `UPDATE payment_receipt SET reversal_of_receipt_id = id WHERE id = 1`,
    ];
    for (const sql of receiptRejects) {
      let threw = false;
      try {
        await db.prepare(sql).run();
      } catch {
        threw = true;
      }
      expect(threw).toBe(true);
    }
  });

  it('keeps counters unique per type/date via primary key', async () => {
    const db = env.DB;
    await db
      .prepare(
        `INSERT INTO business_number_counter (document_type, business_date, last_seq, updated_at) VALUES ('contract', '2026-08-24', 5, '${NOW}')`,
      )
      .run();
    let threw = false;
    try {
      await db
        .prepare(
          `INSERT INTO business_number_counter (document_type, business_date, last_seq, updated_at) VALUES ('contract', '2026-08-24', 6, '${NOW}')`,
        )
        .run();
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    // Same date different type is fine.
    await db
      .prepare(
        `INSERT OR IGNORE INTO business_number_counter (document_type, business_date, last_seq, updated_at) VALUES ('service_case', '2026-08-24', 1, '${NOW}')`,
      )
      .run();
    const rows = await db
      .prepare(
        "SELECT COUNT(*) AS count FROM business_number_counter WHERE business_date = '2026-08-24'",
      )
      .first<{ count: number }>();
    expect(rows?.count ?? 0).toBe(2);
  });

  it('passes PRAGMA foreign_key_check on the main database', async () => {
    expect(await foreignKeyCheck(env.DB)).toEqual([]);
  });
});

async function seedAccountAndOrg(db: D1Database): Promise<void> {
  const existing = await db
    .prepare('SELECT COUNT(*) AS count FROM account')
    .first<{ count: number }>();
  if ((existing?.count ?? 0) > 0) return;
  await db
    .prepare(
      `INSERT INTO account (id, username, username_normalized, password_algorithm, password_iterations,
         password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
         password_changed_at, row_version, created_at, updated_at)
       VALUES (1,'c-root','c-root','pbkdf2-sha256',1000,'s','h','合同管理员',1,1,0,'${NOW}',1,'${NOW}','${NOW}')`,
    )
    .run();
}

async function seedContract(db: D1Database): Promise<void> {
  await seedAccountAndOrg(db);
  await db
    .prepare(
      `INSERT OR IGNORE INTO organization_unit (id, type, name, normalized_name, importance, is_internal, row_version, created_at, updated_at)
       VALUES (1, 'university', '合同大学', '合同大学', 'normal', 0, 1, '${NOW}', '${NOW}')`,
    )
    .run();
  await db
    .prepare(
      `INSERT OR IGNORE INTO contract (id, contract_no, title, amount_cents, owner_account_id, created_by_account_id, created_at, updated_at)
       VALUES (1, 'RD260824001', '约束合同', 500000, 1, 1, '${NOW}', '${NOW}')`,
    )
    .run();
}

async function seedInstallmentWithReceipt(db: D1Database): Promise<void> {
  await seedContract(db);
  await db
    .prepare(
      `INSERT OR IGNORE INTO payment_installment (id, contract_id, seq_no, name, due_date, amount_cents, row_version, created_at, updated_at)
       VALUES (1, 1, 1, '首期', '2026-09-30', 300000, 1, '${NOW}', '${NOW}')`,
    )
    .run();
  await db
    .prepare(
      `INSERT OR IGNORE INTO payment_receipt (payment_installment_id, received_date, amount_cents, method, created_by_account_id, created_at)
       VALUES (1, '2026-08-20', 150000, 'bank_transfer', 1, '${NOW}')`,
    )
    .run();
}

describe('number formatting helpers (3A04 prerequisites)', () => {
  it('formats RD/SV numbers with Shanghai business dates', () => {
    expect(shanghaiBusinessDate('2026-08-31T17:30:00.000Z')).toBe('2026-09-01');
    expect(shanghaiBusinessDate('2026-08-31T15:59:59.000Z')).toBe('2026-08-31');
    expect(buildContractNo('2026-08-24', 7)).toBe('RD260824007');
    expect(buildContractNo('2026-08-24', 999)).toBe('RD260824999');
    expect(buildServiceCaseNo('2026-01-02', 12)).toBe('SV260102012');
  });
});
