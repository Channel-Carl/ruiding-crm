import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';

it('preserves notification rows, read/resolved state, sequence and FK integrity across migration 0035', async () => {
  const db = env.MIGRATION_INCR;
  const migrations = env.TEST_MIGRATIONS;
  const boundary = migrations.findIndex((migration) => migration.name.startsWith('0035'));
  expect(boundary).toBeGreaterThan(0);
  await applyD1Migrations(db, migrations.slice(0, boundary));
  const now = '2026-10-19T00:00:00.000Z';
  await db
    .prepare(
      `INSERT INTO account (id,username,username_normalized,display_name,
    password_algorithm,password_iterations,password_salt,password_hash,is_admin,is_active,
    must_change_password,password_changed_at,created_at,updated_at)
    VALUES (1,'migration-maintenance','migration-maintenance','迁移验证','pbkdf2-sha256',100000,'salt','hash',1,1,0,?,?,?)`,
    )
    .bind(now, now, now)
    .run();
  await db
    .prepare(
      `INSERT INTO notification(id,recipient_account_id,type,title,message,entity_type,dedup_key,
    remind_at,read_at,resolved_at,created_at) VALUES (500,1,'system','旧提醒','保留状态','system','migration-35',?,?,?,?)`,
    )
    .bind(now, now, now, now)
    .run();
  await db
    .prepare(
      `INSERT INTO notification(id,recipient_account_id,type,title,message,entity_type,dedup_key,
    remind_at,created_at) VALUES (800,1,'system','旧提醒','待清理','system','deleted-35',?,?)`,
    )
    .bind(now, now)
    .run();
  await db.prepare('DELETE FROM notification WHERE id=800').run();
  const before = await db.prepare('SELECT * FROM notification ORDER BY id').all();
  await applyD1Migrations(db, migrations.slice(boundary, boundary + 1));
  expect((await db.prepare('SELECT * FROM notification ORDER BY id').all()).results).toEqual(
    before.results,
  );
  const inserted = await db
    .prepare(
      `INSERT INTO notification(recipient_account_id,type,title,message,entity_type,dedup_key,
    remind_at,created_at) VALUES (1,'maintenance_due','新维护提醒','新提醒','asset','new-35',?,?)`,
    )
    .bind(now, now)
    .run()
    .catch((error) => error);
  // The new type is allowed, but a non-system object must still have an entity_id.
  expect(String(inserted)).toContain('CHECK constraint failed');
  const next = await db
    .prepare(
      `INSERT INTO notification(recipient_account_id,type,title,message,entity_type,entity_id,dedup_key,
    remind_at,created_at) VALUES (1,'maintenance_due','新维护提醒','新提醒','asset',1,'new-35',?,?)`,
    )
    .bind(now, now)
    .run();
  expect(next.meta.last_row_id).toBeGreaterThan(800);
  await expect(
    db
      .prepare(
        `INSERT INTO notification(recipient_account_id,type,title,message,entity_type,entity_id,dedup_key,
    remind_at,created_at) VALUES (1,'maintenance_due','重复','重复','asset',1,'new-35',?,?)`,
      )
      .bind(now, now)
      .run(),
  ).rejects.toThrow('UNIQUE');
  expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toHaveLength(0);
});
