import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { getTableColumns } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../../api/src/db/schema';
import { SLICE04_INDEXES, SLICE04_TABLES } from '../fixtures/slice01-schema';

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

function rowChecksum(row: Record<string, unknown>): string {
  return Object.keys(row)
    .sort()
    .map((key) => `${key}=${JSON.stringify(row[key] ?? null)}`)
    .join('|');
}

async function expectReject(db: D1Database, sql: string, label: string, binds: unknown[] = []) {
  let threw = false;
  try {
    await db
      .prepare(sql)
      .bind(...binds)
      .run();
  } catch {
    threw = true;
  }
  expect(threw, label).toBe(true);
}

describe('slice-04 migration verification (4A01/4A03/4A04)', () => {
  it('upgrades a slice-3 database incrementally; legacy task rows survive verbatim', async () => {
    const incr = env.MIGRATION_INCR;
    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(0, 3));

    const preTask = await incr.prepare('PRAGMA table_info(task)').all<TableInfoRow>();
    expect(preTask.results.map((row) => row.name)).not.toContain('service_case_id');

    await incr
      .prepare(
        `INSERT INTO account (id, username, username_normalized, password_algorithm, password_iterations,
           password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
           password_changed_at, row_version, created_at, updated_at)
         VALUES (41, 'legacy-root', 'legacy-root', 'pbkdf2-sha256', 1000, 's', 'h', '旧账号', 1, 1, 0, '${NOW}', 7, '${NOW}', '${NOW}')`,
      )
      .run();
    await incr
      .prepare(
        `INSERT INTO organization_unit (id, type, name, normalized_name, importance, is_internal, row_version, created_at, updated_at)
         VALUES (41, 'university', '迁移大学', '迁移大学', 'normal', 0, 1, '${NOW}', '${NOW}')`,
      )
      .run();
    await incr
      .prepare(
        `INSERT INTO task (
           id, title, description, assignee_account_id, due_at, priority, status, completed_at,
           organization_unit_id, created_by_account_id, row_version, created_at, updated_at
         ) VALUES (41, '重建前任务', '备注', 41, '2026-09-01T09:00:00.000Z', 'high', 'pending',
             NULL, 41, 41, 5, '2026-08-01T00:00:00.000Z', '2026-08-02T00:00:00.000Z')`,
      )
      .run();

    const before = await incr.prepare('SELECT * FROM task WHERE id = 41').first<Record<string, unknown>>();
    expect(before).toBeTruthy();
    // procurement_need_id is dropped by slice-06 (0009); exclude it from the verbatim check.
    const beforeWithoutLegacy = { ...(before ?? {}) };
    delete beforeWithoutLegacy.procurement_need_id;
    const beforeChecksum = rowChecksum(beforeWithoutLegacy);
    const beforeSeq = await incr
      .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'task'")
      .first<{ seq: number }>();

    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(3));

    const after = await incr.prepare('SELECT * FROM task WHERE id = 41').first<Record<string, unknown>>();
    expect(after && 'service_case_id' in after).toBe(true);
    expect(after?.service_case_id).toBeNull();

    const afterWithoutLegacy = { ...(after ?? {}) };
    delete afterWithoutLegacy.service_case_id;
    // Columns changed by later rebuilds: 0006 added parent_task_id, slice-06 (0009) dropped procurement_need_id.
    delete afterWithoutLegacy.parent_task_id;
    delete afterWithoutLegacy.procurement_need_id;
    expect(rowChecksum(afterWithoutLegacy)).toBe(beforeChecksum);

    for (const [key, value] of Object.entries(before ?? {})) {
      if (key === 'procurement_need_id') {
        // Removed by the slice-06 unification; the link now lives on opportunity only.
        expect(key in (after ?? {})).toBe(false);
        continue;
      }
      expect(after?.[key], `column ${key}`).toEqual(value);
    }

    const afterSeq = await incr
      .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'task'")
      .first<{ seq: number }>();
    expect(afterSeq?.seq ?? 0).toBeGreaterThanOrEqual(beforeSeq?.seq ?? 41);

    await incr
      .prepare(
        `INSERT INTO task (title, assignee_account_id, due_at, status, organization_unit_id,
           created_by_account_id, created_at, updated_at)
         VALUES ('重建后任务', 41, '2026-10-01T09:00:00.000Z', 'pending', 41, 41, '${NOW}', '${NOW}')`,
      )
      .run();
    const rebuilt = await incr
      .prepare("SELECT id FROM task WHERE title = '重建后任务'")
      .first<{ id: number }>();
    expect(rebuilt?.id ?? 0).toBeGreaterThan(41);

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
         VALUES ('unknown','品牌X','品牌x','型号Y','型号y', 41, 41, 1, 1, '${NOW}', '${NOW}')`,
      )
      .run();
    const assetRow = await incr.prepare('SELECT id FROM asset ORDER BY id DESC LIMIT 1').first<{ id: number }>();
    await incr
      .prepare(
        `INSERT INTO service_case (case_no, asset_id, type, subject, problem_description, owner_account_id,
           reported_at, created_at, updated_at)
         VALUES ('SV260824001', ?, 'repair', '无法开机', '描述', 41, '${NOW}', '${NOW}', '${NOW}')`,
      )
      .bind(assetRow?.id ?? 0)
      .run();
    const caseRow = await incr.prepare('SELECT id FROM service_case').first<{ id: number }>();

    await incr
      .prepare(
        `INSERT INTO task (title, assignee_account_id, due_at, status, service_case_id,
           created_by_account_id, created_at, updated_at)
         VALUES ('售后任务', 41, '2026-09-20T09:00:00.000Z', 'pending', ?, 41, '${NOW}', '${NOW}')`,
      )
      .bind(caseRow?.id ?? 0)
      .run();

    const fkTask = await incr
      .prepare("SELECT COUNT(*) AS count FROM task WHERE title = '售后任务'")
      .first<{ count: number }>();
    expect(fkTask?.count).toBe(1);

    await expectReject(incr, 'DELETE FROM service_case WHERE id=?', 'task FK restricts service_case delete', [
      caseRow?.id ?? 0,
    ]);

    const indexes = (
      await incr.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='task'").all<{ name: string }>()
    ).results.map((row) => row.name);
    expect(indexes).toContain('idx_task_service');
    expect(indexes).toContain('idx_task_assignee_open');
    expect(indexes).toContain('idx_task_opportunity');

    expect(await foreignKeyCheck(incr)).toEqual([]);
  });
});

describe('slice-04 schema conformance (4A02/4A05/4A06)', () => {
  it('creates all slice-4 tables and named indexes', async () => {
    const tables = (
      await env.DB.prepare(
        `SELECT name FROM sqlite_master WHERE type='table'
             AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations'`,
      ).all<{ name: string }>()
    ).results.map((row) => row.name);
    for (const table of SLICE04_TABLES) {
      expect(tables).toContain(table);
    }

    const indexes = (
      await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'").all<{
        name: string;
      }>()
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
      task: schema.task,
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
    await db
      .prepare(
        `INSERT INTO account (username, username_normalized, password_algorithm, password_iterations,
           password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
           password_changed_at, row_version, created_at, updated_at)
         VALUES ('slice04-root', 'slice04-root', 'pbkdf2-sha256', 1000, 's', 'h', '约束账号', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}')`,
      )
      .run();
    const accountId = (
      await db.prepare("SELECT id FROM account WHERE username = 'slice04-root'").first<{ id: number }>()
    )?.id;
    expect(accountId).toBeTruthy();

    await db
      .prepare(
        `INSERT INTO organization_unit (type, name, normalized_name, importance, is_internal, row_version, created_at, updated_at)
         VALUES ('university', '约束大学', '约束大学', 'normal', 0, 1, '${NOW}', '${NOW}')`,
      )
      .run();
    const orgId = (
      await db.prepare("SELECT id FROM organization_unit WHERE name = '约束大学'").first<{ id: number }>()
    )?.id;
    expect(orgId).toBeTruthy();

    const rejects: Array<[string, string]> = [
      [
        'bad source',
        `INSERT INTO asset (source_type, brand, brand_normalized, model, model_normalized,
         owner_organization_unit_id, installed_organization_unit_id, quantity, created_at, updated_at)
       VALUES ('alien', 'B', 'b', 'M', 'm', ${orgId}, ${orgId}, 1, '${NOW}', '${NOW}')`,
      ],
      [
        'our_contract without item',
        `INSERT INTO asset (source_type, contract_item_id, brand, brand_normalized, model, model_normalized,
         owner_organization_unit_id, installed_organization_unit_id, quantity, created_at, updated_at)
       VALUES ('our_contract', NULL, 'B', 'b', 'M', 'm', ${orgId}, ${orgId}, 1, '${NOW}', '${NOW}')`,
      ],
      [
        'serial with qty>1',
        `INSERT INTO asset (source_type, brand, brand_normalized, model, model_normalized, serial_no, serial_no_normalized,
         owner_organization_unit_id, installed_organization_unit_id, quantity, created_at, updated_at)
       VALUES ('unknown', 'B', 'b', 'M', 'm', 'SN001', 'SN001', ${orgId}, ${orgId}, 2, '${NOW}', '${NOW}')`,
      ],
      [
        'warranty until < start',
        `INSERT INTO asset (source_type, brand, brand_normalized, model, model_normalized,
         owner_organization_unit_id, installed_organization_unit_id, quantity, warranty_start_date, warranty_until, created_at, updated_at)
       VALUES ('unknown', 'B', 'b', 'M', 'm', ${orgId}, ${orgId}, 1, '2026-01-01', '2025-01-01', '${NOW}', '${NOW}')`,
      ],
      [
        'warranty until without start',
        `INSERT INTO asset (source_type, brand, brand_normalized, model, model_normalized,
         owner_organization_unit_id, installed_organization_unit_id, quantity, warranty_until, created_at, updated_at)
       VALUES ('unknown', 'B', 'b', 'M', 'm', ${orgId}, ${orgId}, 1, '2026-12-31', '${NOW}', '${NOW}')`,
      ],
    ];
    for (const [label, sql] of rejects) {
      await expectReject(db, sql, label);
    }

    await db
      .prepare(
        `INSERT INTO asset (source_type, brand, brand_normalized, model, model_normalized,
           owner_organization_unit_id, installed_organization_unit_id, quantity, created_at, updated_at)
         VALUES ('unknown', 'B', 'b', 'M', 'm', ${orgId}, ${orgId}, 1, '${NOW}', '${NOW}')`,
      )
      .run();
    const assetId = (await db.prepare('SELECT id FROM asset ORDER BY id DESC LIMIT 1').first<{ id: number }>())?.id;
    expect(assetId).toBeTruthy();

    await expectReject(
      db,
      `INSERT INTO service_case (case_no, asset_id, type, subject, problem_description, owner_account_id, reported_at, created_at, updated_at)
       VALUES (?, ${assetId}, 'repair', 's', 'p', ${accountId}, '${NOW}', '${NOW}', '${NOW}')`,
      'bad case_no',
      ['SV2608241'],
    );
    await expectReject(
      db,
      `INSERT INTO service_case (case_no, asset_id, type, priority, status, subject,
         problem_description, owner_account_id, reported_at, resolved_at, resolution, created_at, updated_at)
       VALUES ('SV260824901', ${assetId}, 'repair', 'normal', 'resolved', 's', 'p', ${accountId}, '${NOW}', '${NOW}', NULL, '${NOW}', '${NOW}')`,
      'resolved missing resolution',
    );
    await expectReject(
      db,
      `INSERT INTO service_case (case_no, asset_id, type, priority, status, subject,
         problem_description, owner_account_id, reported_at, closed_at, created_at, updated_at)
       VALUES ('SV260824902', ${assetId}, 'repair', 'normal', 'closed', 's', 'p', ${accountId}, '${NOW}', '${NOW}', '${NOW}', '${NOW}')`,
      'closed without resolution',
    );
    await expectReject(
      db,
      `INSERT INTO service_case (case_no, asset_id, type, priority, status, subject,
         problem_description, owner_account_id, reported_at, cancel_reason, created_at, updated_at)
       VALUES ('SV260824903', ${assetId}, 'repair', 'normal', 'cancelled', 's', 'p', ${accountId}, '${NOW}', NULL, '${NOW}', '${NOW}')`,
      'cancelled missing reason',
    );

    await db
      .prepare(
        `INSERT INTO service_case (case_no, asset_id, type, subject, problem_description, owner_account_id,
           reported_at, created_at, updated_at)
         VALUES ('SV260824100', ${assetId}, 'repair', '合法事件', '描述', ${accountId}, '${NOW}', '${NOW}', '${NOW}')`,
      )
      .run();
    const caseId = (
      await db.prepare("SELECT id FROM service_case WHERE case_no = 'SV260824100'").first<{ id: number }>()
    )?.id;
    expect(caseId).toBeTruthy();
    await expectReject(
      db,
      `UPDATE service_case SET related_case_id = id WHERE id = ?`,
      'related self',
      [caseId ?? 0],
    );

    await expectReject(
      db,
      `INSERT INTO service_part (service_case_id, part_name, quantity, unit_price_cents, amount_cents, created_at, updated_at)
       VALUES (${caseId}, '滤芯', 2, 100, 50, '${NOW}', '${NOW}')`,
      'part amount mismatch',
    );
    await expectReject(
      db,
      `INSERT INTO service_action (service_case_id, action_at, handler_account_id, action_type, description, voided_at, created_at)
       VALUES (${caseId}, '${NOW}', ${accountId}, 'note', '记录', '${NOW}', '${NOW}')`,
      'void fields not grouped',
    );
    await expectReject(
      db,
      `INSERT INTO notification (recipient_account_id, type, title, message, entity_type, dedup_key, remind_at, created_at)
       VALUES (${accountId}, 'task_due', 't', 'm', 'opportunity', 'k-${NOW}', '${NOW}', '${NOW}')`,
      'entity_id required for non-system notification',
    );
    // slice-06: link-less tasks are allowed (0007 dropped the link guard).
    await db
      .prepare(
        `INSERT INTO task (title, assignee_account_id, due_at, status, created_by_account_id, created_at, updated_at)
         VALUES ('无关联任务合法', ${accountId}, '2026-10-01T09:00:00.000Z', 'pending', ${accountId}, '${NOW}', '${NOW}')`,
      )
      .run();
  });

  it('passes PRAGMA foreign_key_check on the main database', async () => {
    expect(await foreignKeyCheck(env.DB)).toEqual([]);
  });
});
