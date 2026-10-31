import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, it, expect } from 'vitest';
describe('0038 release and feedback migration', () => {
  it('applies fresh and incremental migrations without altering previous records', async () => {
    const releaseFeedbackIndex = env.TEST_MIGRATIONS.findIndex((migration) =>
      migration.name.includes('0038'),
    );
    expect(releaseFeedbackIndex).toBeGreaterThanOrEqual(0);
    const before = env.TEST_MIGRATIONS.slice(0, releaseFeedbackIndex);
    await applyD1Migrations(env.MIGRATION_FRESH, env.TEST_MIGRATIONS);
    await applyD1Migrations(env.MIGRATION_INCR, before);
    await env.MIGRATION_INCR.prepare(
      "INSERT INTO account(username,username_normalized,display_name,password_algorithm,password_iterations,password_salt,password_hash,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at) VALUES('migration38','migration38','preserved','pbkdf2-sha256',1,'s','h',1,1,0,'2026-01-01','2026-01-01','2026-01-01')",
    ).run();
    await applyD1Migrations(env.MIGRATION_INCR, env.TEST_MIGRATIONS);
    const row = await env.MIGRATION_INCR.prepare(
      "SELECT id,display_name FROM account WHERE username='migration38'",
    ).first<{ id: number; display_name: string }>();
    expect(row?.display_name).toBe('preserved');
    const db = env.MIGRATION_INCR;
    await db
      .prepare("INSERT INTO system_release_read VALUES(?,'test','2026-01-01')")
      .bind(row!.id)
      .run();
    await expect(
      db
        .prepare("INSERT INTO system_release_read VALUES(?,'test','2026-01-01')")
        .bind(row!.id)
        .run(),
    ).rejects.toThrow(/UNIQUE/);
    await expect(db.prepare('DELETE FROM account WHERE id=?').bind(row!.id).run()).rejects.toThrow(
      /FOREIGN KEY/,
    );
    await expect(
      db.prepare("INSERT INTO system_release_read VALUES(99999999,'bad','2026-01-01')").run(),
    ).rejects.toThrow(/FOREIGN KEY/);
    const sql =
      "INSERT INTO system_feedback(account_id,client_request_id,request_digest,type,title,description,status,client_build_id,server_build_id,created_at,updated_at) VALUES(?,?,'digest','bug','x','y',?,'1','1','2026-01-01','2026-01-01')";
    await expect(
      db.prepare(sql).bind(row!.id, crypto.randomUUID(), 'resolved').run(),
    ).rejects.toThrow(/CHECK/);
    await db.prepare(sql).bind(row!.id, 'uuid', 'pending').run();
    await expect(db.prepare(sql).bind(row!.id, 'uuid', 'pending').run()).rejects.toThrow(/UNIQUE/);
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  });
});
