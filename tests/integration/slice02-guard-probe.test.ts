import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
  classifyD1BatchError,
  isForeignKeyFailure,
  isGuardedAuditFailure,
  isNonAuditNotNullFailure,
} from '../../api/src/db/transaction/guarded-batch';

const NOW = '2026-08-24T05:00:00.000Z';

async function base(): Promise<{ accountId: number; orgId: number; oppId: number }> {
  const db = env.DB;
  const account = await db
    .prepare(
      `INSERT INTO account (username, username_normalized, password_algorithm, password_iterations,
         password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
         password_changed_at, row_version, created_at, updated_at)
       VALUES ('probe', 'probe', 'pbkdf2-sha256', 1000, 's', 'h', '探针', 0, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}')`,
    )
    .run()
    .then((result) => Number(result.meta.last_row_id));
  const org = await db
    .prepare(
      `INSERT INTO organization_unit (type, name, normalized_name, importance, is_internal,
         row_version, created_at, updated_at)
       VALUES ('university', '探针大学', '探针大学', 'normal', 0, 1, '${NOW}', '${NOW}')`,
    )
    .run()
    .then((result) => Number(result.meta.last_row_id));
  const opp = await db
    .prepare(
      `INSERT INTO opportunity (title, organization_unit_id, owner_account_id, win_probability,
         source, created_at, updated_at)
       VALUES ('探针商机', ?, ?, 5, 'outbound', '${NOW}', '${NOW}')`,
    )
    .bind(org, account)
    .run()
    .then((result) => Number(result.meta.last_row_id));
  await db
    .prepare(
      `INSERT INTO opportunity_stage_history (opportunity_id, from_stage, to_stage, changed_by_account_id, changed_at)
       VALUES (?, NULL, 'lead', ?, '${NOW}')`,
    )
    .bind(opp, account)
    .run();
  return { accountId: account, orgId: org, oppId: opp };
}

describe('replaceProducts stale-version guard probe', () => {
  it('rejects product replacement when row_version moved externally', async () => {
    const db = env.DB;
    const ids = await base();

    const bumped = await db
      .prepare(
        `UPDATE opportunity SET remark = '外部修改', updated_at = ?, row_version = row_version + 1 WHERE id = ?`,
      )
      .bind(NOW, ids.oppId)
      .run();
    expect(bumped.meta.changes).toBe(1);

    const current = await db
      .prepare('SELECT row_version FROM opportunity WHERE id = ?')
      .bind(ids.oppId)
      .first<{ row_version: number }>();
    expect(current?.row_version).toBe(2);

    // Attempt the guarded batch exactly like OpportunityService.replaceProducts does.
    const statements = [
      db.prepare('DELETE FROM opportunity_product WHERE opportunity_id = ?').bind(ids.oppId),
      db
        .prepare('UPDATE opportunity SET amount_cents = ?, updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?')
        .bind(123, NOW, ids.oppId, 1),
    ];
    const guard = `(SELECT row_version FROM opportunity WHERE id = ${ids.oppId}) = 1`;
    const auditSql = `INSERT INTO audit_log (
        account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, ip_hash, created_at
      ) SELECT ${ids.accountId}, CASE WHEN ${guard} THEN 'opportunity.products' ELSE NULL END,
        'opportunity', ${ids.oppId}, NULL, '{}', NULL, 'req_probe', NULL, '${NOW}'`;
    statements.unshift(db.prepare(auditSql));

    let caughtError: unknown;
    try {
      await db.batch(statements);
    } catch (err) {
      caughtError = err;
    }
    expect(caughtError, 'batch must abort when version guard fails').toBeDefined();
    expect(isGuardedAuditFailure(caughtError)).toBe(true);
    expect(classifyD1BatchError(caughtError)).toBe('STALE_WRITE');

    const products = await db
      .prepare('SELECT COUNT(*) AS count FROM opportunity_product WHERE opportunity_id = ?')
      .bind(ids.oppId)
      .first<{ count: number }>();
    expect(products?.count ?? -1).toBe(0); // rollback left no partial writes
  });

  it('proves non-audit NOT NULL and foreign key failures are NOT classified as STALE_WRITE', async () => {
    const db = env.DB;
    await db.prepare('PRAGMA foreign_keys = ON;').run();

    // 1. Foreign key failure probe
    let fkError: unknown;
    try {
      await db
        .prepare('INSERT INTO opportunity_product (opportunity_id, product_id, quantity, estimated_unit_price_cents, created_at, updated_at) VALUES (999999, 999999, 1, 100, ?, ?)')
        .bind(NOW, NOW)
        .run();
    } catch (e) {
      fkError = e;
    }
    expect(fkError).toBeDefined();
    expect(isForeignKeyFailure(fkError)).toBe(true);
    expect(isGuardedAuditFailure(fkError)).toBe(false);
    expect(classifyD1BatchError(fkError)).toBe('FOREIGN_KEY');

    // 2. Non-audit NOT NULL failure probe
    let notNullError: unknown;
    try {
      // title is NOT NULL in opportunity
      await db
        .prepare('INSERT INTO opportunity (organization_unit_id, owner_account_id, title) VALUES (1, 1, NULL)')
        .run();
    } catch (e) {
      notNullError = e;
    }
    expect(notNullError).toBeDefined();
    expect(isNonAuditNotNullFailure(notNullError)).toBe(true);
    expect(isGuardedAuditFailure(notNullError)).toBe(false);
    expect(classifyD1BatchError(notNullError)).toBe('NON_AUDIT_NOT_NULL');
  });
});
