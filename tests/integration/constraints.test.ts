import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

describe('foreign keys and CHECK constraints', () => {
  it('reports no foreign key violations after migration', async () => {
    const rows = await env.DB.prepare('PRAGMA foreign_key_check').all();
    expect(rows.results).toEqual([]);
  });

  it('rejects an unknown permission module', async () => {
    await env.DB.prepare(
      `INSERT INTO account (
        username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active,
        must_change_password, password_changed_at, created_at, updated_at
      ) VALUES ('moduser', 'moduser', 'pbkdf2-sha256', 100000, 'c2FsdA', 'aGFzaA', '模块用户', 0, 1, 0, '2026-08-24T00:00:00.000Z', '2026-08-24T00:00:00.000Z', '2026-08-24T00:00:00.000Z')`,
    ).run();
    const account = await env.DB.prepare(
      `SELECT id FROM account WHERE username_normalized = 'moduser'`,
    ).first<{ id: number }>();

    await expect(
      env.DB.prepare(
        `INSERT INTO account_permission (account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id)
         VALUES (?, 'payments', 1, 0, 0, '2026-08-24T00:00:00.000Z', ?)`,
      )
        .bind(account?.id, account?.id)
        .run(),
    ).rejects.toThrow();
  });

  it('rejects edit without view on account_permission', async () => {
    const account = await env.DB.prepare(
      `SELECT id FROM account WHERE username_normalized = 'moduser'`,
    ).first<{ id: number }>();

    await expect(
      env.DB.prepare(
        `INSERT INTO account_permission (account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id)
         VALUES (?, 'system', 0, 1, 0, '2026-08-24T00:00:00.000Z', ?)`,
      )
        .bind(account?.id, account?.id)
        .run(),
    ).rejects.toThrow();
  });

  it('rejects a second current primary affiliation', async () => {
    const now = '2026-08-24T00:00:00.000Z';
    await env.DB.prepare(
      `INSERT INTO organization_unit (
        type, name, normalized_name, importance, is_internal, row_version, created_at, updated_at
      ) VALUES ('university', '约束测试大学A', '约束测试大学a', 'normal', 0, 1, ?, ?),
               ('university', '约束测试大学B', '约束测试大学b', 'normal', 0, 1, ?, ?)`,
    )
      .bind(now, now, now, now)
      .run();
    await env.DB.prepare(
      `INSERT INTO contact (name, row_version, created_at, updated_at) VALUES ('约束联系人', 1, ?, ?)`,
    )
      .bind(now, now)
      .run();

    const orgs = await env.DB.prepare(
      `SELECT id, name FROM organization_unit WHERE name LIKE '约束测试大学%' ORDER BY name`,
    ).all<{ id: number; name: string }>();
    const contact = await env.DB.prepare(
      `SELECT id FROM contact WHERE name = '约束联系人'`,
    ).first<{ id: number }>();
    const firstOrg = orgs.results[0]?.id;
    const secondOrg = orgs.results[1]?.id;

    await env.DB.prepare(
      `INSERT INTO contact_affiliation (contact_id, organization_unit_id, is_primary, start_date, created_at, updated_at)
       VALUES (?, ?, 1, '2024-01-01', ?, ?)`,
    )
      .bind(contact?.id, firstOrg, now, now)
      .run();

    await expect(
      env.DB.prepare(
        `INSERT INTO contact_affiliation (contact_id, organization_unit_id, is_primary, start_date, created_at, updated_at)
         VALUES (?, ?, 1, '2025-01-01', ?, ?)`,
      )
        .bind(contact?.id, secondOrg, now, now)
        .run(),
    ).rejects.toThrow();
  });
});
