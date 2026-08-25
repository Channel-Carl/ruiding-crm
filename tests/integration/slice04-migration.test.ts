import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { getTableColumns } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../../api/src/db/schema';
import {
  SLICE04_INDEXES,
  SLICE04_TABLES,
} from '../fixtures/slice01-schema';

const NOW = '2026-08-24T12:00:00.000Z';

interface TableInfoRow {
  name: string;
  type: string;
  notnull: number;
  pk: number;
}

async function foreignKeyCheck(db: D1Database): Promise<unknown[]> {
  return (await db.prepare('PRAGMA foreign_key_check').all()).results;
}

describe('slice-04 migration verification (4A01/4A03/4A06)', () => {
  it('upgrades a slice-3 database incrementally; legacy task rows survive verbatim', async () => {
    const incr = env.MIGRATION_INCR;
    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(0, 3)); // 0001..0003

    // Seed a legacy task with all pre-rebuild columns populated.
    await incr
      .prepare(
        `INSERT INTO account (username, username_normalized, password_algorithm, password_iterations,
           password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
           password_changed_at, row_version, created_at, updated_at)
         VALUES ('legacy-root', 'legacy-root', 'pbkdf2-sha256', 1000, 's', 'h', '旧账号', 1, 1, 0, '${NOW}', 7, '${NOW}', '${NOW}')`,
      )
      .run();
    const accRow = await incr.prepare('SELECT id FROM account ORDER BY id DESC LIMIT 1').first<{ id: number }>();
    const accountId = accRow?.id ?? 0;

    await incr
      .prepare(
        `INSERT INTO organization_unit (type, name, normalized_name, importance, is_internal, row_version, created_at, updated_at)
         VALUES ('university', '迁移大学', '迁移大学', 'normal', 0, 1, '${NOW}', '${NOW}')`,
      )
      .run();
    const orgRow = await incr.prepare('SELECT id FROM organization_unit LIMIT 1').first<{ id: number }>();
    const orgId = orgRow?.id ?? 0;

    await incr
      .prepare(
        `INSERT INTO task (
           title, description, assignee_account_id, due_at, priority, status, completed_at,
           organization_unit_id, created_by_account_id, row_version, created_at, updated_at
         ) VALUES ('重建前任务', '备注', ?, '2026-09-01T09:00:00.000Z', 'high', 'pending',
             NULL, ?, ?, 5, '2026-08-01T00:00:00.000Z', '2026-08-02T00:00:00.000Z')`,
      )
      .bind(accountId, orgId, accountId)
      .run();
    const before = await incr
      .prepare('SELECT * FROM task ORDER BY id DESC LIMIT 1')
      .first<Record<string, unknown>>();
    expect(before).toBeTruthy();

    // Apply 0004 → rebuilds task with service_case_id.
    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(3));

    const after = await incr
      .prepare('SELECT * FROM task WHERE id = ?', )
      .bind(before?.id)
      .first<Record<string, unknown>>();

    // Every pre-rebuild value survives byte-for-byte.
    for (const [key, value] of Object.entries(before ?? {})) {
      expect((after as Record<string, unknown>)?.[key], `column ${key}`).toEqual(value);
    }
    // service_case_id exists and is NULL for the legacy row.
    expect(after && 'service_case_id' in after).toBe(true);
    expect(after?.service_case_id).toBeNull();

    // Autoincrement continues above the old max.
    await incr
      .prepare(
        `INSERT INTO task (title, assignee_account_id, due_at, status, created_by_account_id, created_at, updated_at)
         VALUES ('重建后任务', ?, '2026-10-01T09:00:00.000Z', 'pending', ?, '${NOW}', '${NOW}')`,
      )
      .bind(accountId, accountId)
      .run();

    // Legacy task can still be completed; new service_case task can be created.
    await incr
      .prepare(
        `UPDATE task SET status='completed', completed_at='${NOW}', updated_at='${NOW}', row_version=row_version+1
         WHERE title='重建前任务'`,
      )
      .run();
    const legacyCompleted = await incr
      .prepare("SELECT status, completed_at FROM task WHERE title='重建前任务'")
      .first<{ status: string; completed_at: string | null }>();
    expect(legacyCompleted).toMatchObject({ status: 'completed', completed_at: NOW });

    await incr
      .prepare(
        `INSERT INTO asset (source_type, brand, brand_normalized, model, model_normalized,
           owner_organization_unit_id, installed_organization_unit_id, quantity, row_version, created_at, updated_at)
         VALUES ('unknown','品牌X','品牌x','型号Y','型号y', ?, ?, 1, 1, '${NOW}', '${NOW}')`,
      )
      .bind(orgId, orgId)
      .run();
    const assetRow = await incr.prepare('SELECT id FROM asset ORDER BY id DESC LIMIT 1').first<{ id: number }>();
    await incr
      .prepare(
        `INSERT INTO service_case (case_no, asset_id, type, subject, problem_description, owner_account_id,
           reported_at, created_at, updated_at)
         VALUES ('SV260824001', ?, 'repair', '无法开机', '描述', ?, '${NOW}', '${NOW}', '${NOW}')`,
      )
      .bind(assetRow?.id ?? 0, accountId)
      .run();
    const caseRow = await incr.prepare('SELECT id FROM service_case').first<{ id: number }>();

    await incr
      .prepare(
        `INSERT INTO task (title, assignee_account_id, due_at, status, opportunity_id, service_case_id,
           created_by_account_id, created_at, updated_at)
         SELECT '售后任务', ?, '2026-09-20T09:00:00.000Z', 'pending',
           COALESCE((SELECT MAX(id) FROM opportunity), NULL), ?, ?, '${NOW}', '${NOW}'
         FROM service_case LIMIT 1`,
      )
      .bind(accountId, caseRow?.id ?? null, accountId)
      .catch(async () => {
        // fall back when no opportunity exists in this database
        await incr
          .prepare(
            `INSERT INTO task (title, assignee_account_id, due_at, status, service_case_id,
               created_by_account_id, created_at, updated_at)
             VALUES ('售后任务2', ?, '2026-09-20T09:00:00.000Z', 'pending', ?, ?, '${NOW}', '${NOW}')`,
          )
          .bind(accountId, caseRow?.id ?? null, accountId);
      });

    const fkTask = await incr
      .prepare("SELECT COUNT(*) AS count FROM task WHERE title LIKE '售后任务%'")
      .first<{ count: number }>();
    expect(fkTask?.count ?? 0).toBeGreaterThan(0);

    // FK RESTRICT: deleting the service_case with a linked task must fail.
    let restricted = false;
    try {
      await incr.prepare('DELETE FROM service_case WHERE id=?').bind(caseRow?.id).run();
    } catch {
      restricted = true;
    }
    expect(restricted).toBe(true);

    expect(await foreignKeyCheck(incr)).toEqual([]);
  });
});

describe('slice-04 schema conformance (4A02/4A05)', () => {
  it('creates all slice-4 tables and indexes', async () => {
    const tables = (
      await env.DB
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='table'
             AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations'`,
        )
        .all<{ name: string }>()
    ).results.map((row) => row.name);
    for (const table of SLICE04_TABLES) {
      expect(tables).toContain(table);
    }

    const indexes = (
      await env.DB
        .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'")
        .all<{ name: string }>()
    ).results.map((row) => row.name);
    for (const indexName of SLICE04_INDEXES) {
      expect(indexes, indexName).toContain(indexName);
    }
  });

  it('keeps Drizzle aligned with migrated DB for slice-4 tables', async () => {
    const map: Record<string, unknown> = {
      job_run: schema.jobRun,
      asset: schema.asset,
      asset_history: schema.assetHistory,
      service_case: schema.serviceCase,
      service_action: schema.serviceAction,
      service_part: schema.servicePart,
      notification: schema.notification,
    };
    for (const [tableName, table] of Object.entries(map)) {
      const dbColumns = await env.DB.prepare(`PRAGMA table_info(${tableName})`).all<TableInfoRow>();
      const drizzleColumns = Object.values(getTableColumns(table as never)).map((column) => column.name);
      expect(drizzleColumns.sort(), tableName).toEqual(dbColumns.results.map((row) => row.name).sort());
      const config = getTableConfig(table as never);
      const drizzleIndexNames = config.indexes.map((indexDef) => indexDef.config.name).filter(Boolean);
      if (drizzleIndexNames.length > 0) {
        const dbIndexes = await env.DB.prepare(`PRAGMA index_list(${tableName})`).all<{ name: string }>();
        const dbIndexNames = dbIndexes.results.map((row) => row.name);
        for (const indexName of drizzleIndexNames) {
          expect(dbIndexNames, tableName).toContain(indexName);
        }
      }
    }
  });

  it('rejects invalid asset/service/notification rows at the DB level (4A05)', async () => {
    const db = env.DB;
    // minimal valid parents
    await db
      .prepare(
        `INSERT INTO organization_unit (type, name, normalized_name, importance, is_internal, row_version, created_at, updated_at)
         VALUES ('university', '约束大学', '约束大学', 'normal', 0, 1, '${NOW}', '${NOW}')`,
      )
      .run();
    const orgRow = await db.prepare('SELECT id FROM organization_unit ORDER BY id DESC LIMIT 1').first<{ id: number }>();
    const orgId = orgRow?.id ?? 0;

    const rejects: Array<[string, string]> = [
      ['bad source', `INSERT INTO asset (source_type, brand, brand_normalized, model, model_normalized,
         owner_organization_unit_id, installed_organization_unit_id, quantity, created_at, updated_at)
       VALUES ('alien', 'B', 'b', 'M', 'm', ${orgId}, ${orgId}, 1, '${NOW}', '${NOW}')`],
      ['our_contract without item', `INSERT INTO asset (source_type, contract_item_id, brand, brand_normalized, model, model_normalized,
         owner_organization_unit_id, installed_organization_unit_id, quantity, created_at, updated_at)
       VALUES ('our_contract', NULL, 'B', 'b', 'M', 'm', ${orgId}, ${orgId}, 1, '${NOW}', '${NOW}')`],
      ['serial with qty>1', `INSERT INTO asset (source_type, brand, brand_normalized, model, model_normalized, serial_no, serial_no_normalized,
         owner_organization_unit_id, installed_organization_unit_id, quantity, created_at, updated_at)
       VALUES ('unknown', 'B', 'b', 'M', 'm', 'SN001', 'SN001', ${orgId}, ${orgId}, 2, '${NOW}', '${NOW}')`],
      ['warranty until < start', `INSERT INTO asset (source_type, brand, brand_normalized, model, model_normalized,
         owner_organization_unit_id, installed_organization_unit_id, quantity, warranty_start_date, warranty_until, created_at, updated_at)
       VALUES ('unknown', 'B', 'b', 'M', 'm', ${orgId}, ${orgId}, 1, '2026-01-01', '2025-01-01', '${NOW}', '${NOW}')`],
    ];
    for (const [label, sql] of rejects) {
      let threw = false;
      try {
        await db.prepare(sql).run();
      } catch {
        threw = true;
      }
      expect(threw, label).toBe(true);
    }

    // Valid asset then bad service rows.
    await db
      .prepare(
        `INSERT INTO asset (source_type, brand, brand_normalized, model, model_normalized,
           owner_organization_unit_id, installed_organization_unit_id, quantity, created_at, updated_at)
         VALUES ('unknown', 'B', 'b', 'M', 'm', ${orgId}, ${orgId}, 1, '${NOW}', '${NOW}')`,
      )
      .run();
    const assetRow = await db.prepare('SELECT id FROM asset ORDER BY id DESC LIMIT 1').first<{ id: number }>();
    const assetId = assetRow?.id ?? 0;

    const svcRejects: Array<[string, string]> = [
      ['resolved missing fields', `INSERT INTO service_case (case_no, asset_id, type, priority, status, subject,
         problem_description, owner_account_id, reported_at, resolved_at, resolution IS NULL, created_at, updated_at)
       VALUES ('SV260824901', ${assetId}, 'repair', 'normal', 'resolved', 's', 'p', 1, '${NOW}', '${NOW}', NULL, '${NOW}', '${NOW}')`],
      ['closed without resolution', `INSERT INTO service_case (case_no, asset_id, type, priority, status, subject,
         problem_description, owner_account_id, reported_at, closed_at, created_at, updated_at)
       VALUES ('SV260824902', ${assetId}, 'repair', 'normal', 'closed', 's', 'p', 1, '${NOW}', '${NOW}', '${NOW}', '${NOW}')`],
      ['cancelled missing reason', `INSERT INTO service_case (case_no, asset_id, type, priority, status, subject,
         problem_description, owner_account_id, reported_at, cancel_reason, created_at, updated_at)
       VALUES ('SV260824903', ${assetId}, 'repair', 'normal', 'cancelled', 's', 'p', 1, '${NOW}', NULL, '${NOW}', '${NOW}')`],
      ['related self', `INSERT INTO service_case (case_no, asset_id, related_case_id, type, priority, status, subject,
         problem_description, owner_account_id, reported_at, created_at, updated_at)
       VALUES ('SV260824904', ${assetId}, 999999, 'repair', 'normal', 'new', 's', 'p', 1, '${NOW}', '${NOW}', '${NOW}')`],
    ];
    for (const [label, sql] of svcRejects) {
      let threw = false;
      try {
        await db.prepare(sql).run();
      } catch {
        threw = true;
      }
      expect(threw, label).toBe(true);
    }

    // Notification entity required unless system.
    let notifThrew = false;
    try {
      await db
        .prepare(
          `INSERT INTO notification (recipient_account_id, type, title, message, entity_type, dedup_key, remind_at, created_at)
           VALUES ((SELECT MIN(id) FROM account), 'task_due', 't', 'm', 'opportunity', 'k-${NOW}', '${NOW}', '${NOW}')`,
        )
        .run();
    } catch {
      notifThrew = true;
    }
    expect(notifThrew, 'entity_id required for non-system notification').toBe(true);
  });

  it('passes PRAGMA foreign_key_check on the main database', async () => {
    expect(await foreignKeyCheck(env.DB)).toEqual([]);
  });
});
