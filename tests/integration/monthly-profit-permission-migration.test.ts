import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

describe('月度利润权限迁移', () => {
  it('保留旧权限和字段，不自动授予权限，继续执行字段范围及编辑依赖约束', async () => {
    const db = env.MIGRATION_INCR;
    const profitMigrationIndex = env.TEST_MIGRATIONS.findIndex((migration) => migration.name.startsWith('0030_'));
    expect(profitMigrationIndex).toBeGreaterThanOrEqual(0);
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, profitMigrationIndex));
    await db
      .prepare(
        `INSERT INTO account
      (id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,
       display_name,is_admin,is_active,must_change_password,password_changed_at,row_version,created_at,updated_at)
      VALUES (77,'migration-profit','migration-profit','pbkdf2-sha256',1000,'s','h','测试',0,1,0,'2026-10-09',1,'2026-10-09','2026-10-09')`,
      )
      .run();
    await db
      .prepare(
        `INSERT INTO account_permission
      (account_id,module,can_view,can_edit,can_archive,can_view_contract_amount,can_view_actual_contract_amount,can_view_contract_buyer,can_view_payment_status,updated_at,updated_by_account_id)
      VALUES (77,'contract',1,1,1,1,1,1,1,'2026-10-09',77)`,
      )
      .run();
    const before = (
      await db.prepare('SELECT * FROM account_permission ORDER BY account_id,module').all()
    ).results;
    await applyD1Migrations(db, env.TEST_MIGRATIONS);
    expect(
      (await db.prepare('SELECT * FROM account_permission ORDER BY account_id,module').all())
        .results,
    ).toEqual(before);
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    const insert = (view: number, edit: number, archive: number, amount = 0) =>
      db
        .prepare(
          `INSERT INTO account_permission
      (account_id,module,can_view,can_edit,can_archive,can_view_contract_amount,updated_at,updated_by_account_id)
      VALUES (77,'monthly_profit',?,?,?,?, '2026-10-09',77)`,
        )
        .bind(view, edit, archive, amount)
        .run();
    await expect(insert(0, 1, 0)).rejects.toThrow();
    await expect(insert(1, 1, 1)).rejects.toThrow();
    await expect(insert(1, 0, 0, 1)).rejects.toThrow();
    await insert(1, 1, 0);
    expect(
      await db
        .prepare(
          `SELECT can_view,can_edit,can_archive FROM account_permission WHERE account_id=77 AND module='monthly_profit'`,
        )
        .first(),
    ).toEqual({ can_view: 1, can_edit: 1, can_archive: 0 });
  });
});
