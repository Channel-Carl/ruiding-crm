import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { getTableColumns } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../../api/src/db/schema';
import { SLICE01_TABLES, SLICE02_INDEXES, SLICE02_TABLES, SLICE03_TABLES, SLICE04_TABLES } from '../fixtures/slice01-schema';

interface TableInfoRow {
  name: string;
  type: string;
  notnull: number;
  pk: number;
  dflt_value: unknown;
}

interface IndexListRow {
  name: string;
}

const SLICE02_COLUMNS: Record<string, string[]> = {
  research_project: [
    'id',
    'organization_unit_id',
    'leader_contact_id',
    'name',
    'project_type',
    'funding_source',
    'project_code',
    'status',
    'budget_cents',
    'start_date',
    'end_date',
    'owner_account_id',
    'description',
    'row_version',
    'created_at',
    'updated_at',
    'archived_at',
    'archived_by_account_id',
  ],
  procurement_need: [
    'id',
    'research_project_id',
    'organization_unit_id',
    'primary_contact_id',
    'title',
    'research_purpose',
    'technical_requirements',
    'budget_source',
    'budget_status',
    'budget_cents',
    'budget_expected_date',
    'expected_purchase_date',
    'procurement_method',
    'status',
    'fulfillment_result',
    'fulfilled_date',
    'current_blocker',
    'owner_account_id',
    'row_version',
    'created_at',
    'updated_at',
    'archived_at',
    'archived_by_account_id',
  ],
  opportunity: [
    'id',
    'previous_opportunity_id',
    'procurement_need_id',
    'organization_unit_id',
    'title',
    'owner_account_id',
    'status',
    'stage',
    'amount_cents',
    'amount_override_reason',
    'expected_close_date',
    'win_probability',
    'probability_override_reason',
    'parameter_influence',
    'current_blocker',
    'next_action_summary',
    'next_action_due_date',
    'last_meaningful_activity_at',
    'won_date',
    'lost_date',
    'lost_reason',
    'hold_reason',
    'resume_date',
    'source',
    'remark',
    'row_version',
    'created_at',
    'updated_at',
    'archived_at',
    'archived_by_account_id',
  ],
  activity: [
    'id',
    'type',
    'occurred_at',
    'organization_unit_id',
    'contact_id',
    'research_project_id',
    'procurement_need_id',
    'opportunity_id',
    'subject',
    'content',
    'outcome',
    'is_meaningful_progress',
    'created_by_account_id',
    'row_version',
    'created_at',
    'updated_at',
    'archived_at',
    'archived_by_account_id',
  ],
  task: [
    'id',
    'title',
    'description',
    'assignee_account_id',
    'due_at',
    'priority',
    'status',
    'completed_at',
    'organization_unit_id',
    'contact_id',
    'procurement_need_id',
    'opportunity_id',
    'service_case_id',
    'source_activity_id',
    'created_by_account_id',
    'row_version',
    'created_at',
    'updated_at',
    'archived_at',
    'archived_by_account_id',
  ],
};

const SLICE02_FOREIGN_KEYS: Record<string, Array<{ table: string; from: string; to: string; on_delete: string }>> = {
  task: [
    { table: 'account', from: 'assignee_account_id', to: 'id', on_delete: 'RESTRICT' },
    { table: 'organization_unit', from: 'organization_unit_id', to: 'id', on_delete: 'RESTRICT' },
    { table: 'contact', from: 'contact_id', to: 'id', on_delete: 'RESTRICT' },
    { table: 'procurement_need', from: 'procurement_need_id', to: 'id', on_delete: 'RESTRICT' },
    { table: 'opportunity', from: 'opportunity_id', to: 'id', on_delete: 'RESTRICT' },
    { table: 'service_case', from: 'service_case_id', to: 'id', on_delete: 'RESTRICT' },
    { table: 'activity', from: 'source_activity_id', to: 'id', on_delete: 'SET NULL' },
    { table: 'account', from: 'created_by_account_id', to: 'id', on_delete: 'RESTRICT' },
    {
      table: 'account',
      from: 'archived_by_account_id',
      to: 'id',
      on_delete: 'RESTRICT',
    },
  ],
};

async function foreignKeyCheck(db: D1Database): Promise<unknown[]> {
  const result = await db.prepare('PRAGMA foreign_key_check').all();
  return result.results;
}

async function listTables(db: D1Database): Promise<string[]> {
  const rows = await db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE '_cf_%'
         AND name != 'd1_migrations'
       ORDER BY name`,
    )
    .all<{ name: string }>();
  return rows.results.map((row) => row.name);
}

async function listIndexes(db: D1Database): Promise<string[]> {
  const rows = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'`)
    .all<IndexListRow>();
  return rows.results.map((row) => row.name);
}

describe('slice-02 migration verification (2A01/2A03)', () => {
  it('applies 0001+0002 to an empty database and passes foreign_key_check', async () => {
    await applyD1Migrations(env.MIGRATION_FRESH, env.TEST_MIGRATIONS);

    const tables = await listTables(env.MIGRATION_FRESH);
    expect(tables.sort()).toEqual(
      [...SLICE01_TABLES, ...SLICE02_TABLES, ...SLICE03_TABLES, ...SLICE04_TABLES].sort(),
    );

    const indexes = await listIndexes(env.MIGRATION_FRESH);
    for (const indexName of SLICE02_INDEXES) {
      expect(indexes, `missing index ${indexName}`).toContain(indexName);
    }

    expect(await foreignKeyCheck(env.MIGRATION_FRESH)).toEqual([]);
  });

  it('upgrades a slice-1 database incrementally without touching existing rows', async () => {
    const incr = env.MIGRATION_INCR;

    await applyD1Migrations(incr, env.TEST_MIGRATIONS_0001);
    await incr
      .prepare(
        `INSERT INTO account (
           id, username, username_normalized, password_algorithm, password_iterations,
           password_salt, password_hash, display_name, is_admin, is_active,
           must_change_password, password_changed_at, row_version, created_at, updated_at
         ) VALUES (501, 'legacy', 'legacy', 'pbkdf2-sha256', 1000, 'salt', 'hash', '旧数据', 0, 1, 0, '2026-01-01T00:00:00.000Z', 3, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    await incr
      .prepare(
        `INSERT INTO organization_unit (
           id, type, name, normalized_name, importance, is_internal,
           row_version, created_at, updated_at
         ) VALUES (601, 'university', '升级前机构', '升级前机构', 'normal', 0, 7, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();

    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(1));

    const account = await incr.prepare('SELECT * FROM account WHERE id = 501').first<{
      row_version: number;
      display_name: string;
    }>();
    expect(account).toMatchObject({ row_version: 3, display_name: '旧数据' });
    const org = await incr.prepare('SELECT * FROM organization_unit WHERE id = 601').first<{
      name: string;
      row_version: number;
    }>();
    expect(org).toMatchObject({ name: '升级前机构', row_version: 7 });

    // Slice-2 tables are usable right after the incremental upgrade.
    await incr
      .prepare(
        `INSERT INTO task (
           title, assignee_account_id, due_at, organization_unit_id,
           created_by_account_id, created_at, updated_at
         ) VALUES ('增量升级后的任务', 501, '2026-09-01T09:00:00.000Z', 601, 501, '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z')`,
      )
      .run();
    const legacyTask = await incr
      .prepare("SELECT * FROM task WHERE title = '增量升级后的任务'")
      .first<{ status: string; completed_at: string | null }>();
    expect(legacyTask).toMatchObject({ status: 'pending', completed_at: null });

    expect(await foreignKeyCheck(incr)).toEqual([]);
  });
});

describe('slice-02 schema conformance (2A02/2A03)', () => {
  it('matches physical-model column order for every new main table', async () => {
    for (const [tableName, expectedColumns] of Object.entries(SLICE02_COLUMNS)) {
      const info = await env.DB.prepare(`PRAGMA table_info(${tableName})`).all<TableInfoRow>();
      expect(info.results.map((row) => row.name), tableName).toEqual(expectedColumns);
    }
  });

  it('keeps the final task shape after slice 4 rebuild (service_case_id + idx_task_service)', async () => {
    const info = await env.DB.prepare('PRAGMA table_info(task)').all<TableInfoRow>();
    const columns = info.results.map((row) => row.name);
    expect(columns).toContain('service_case_id');
    const indexes = await env.DB.prepare('PRAGMA index_list(task)').all<IndexListRow>();
    expect(indexes.results.map((row) => row.name)).toContain('idx_task_service');
  });

  it('declares every new index from the physical model in the live database', async () => {
    const indexes = await listIndexes(env.DB);
    for (const indexName of SLICE02_INDEXES) {
      expect(indexes).toContain(indexName);
    }
  });

  it('aligns Drizzle schema definitions with the migrated database', async () => {
    const drizzleTables: Record<string, unknown> = {
      research_project: schema.researchProject,
      research_project_topic: schema.researchProjectTopic,
      procurement_need: schema.procurementNeed,
      procurement_need_topic: schema.procurementNeedTopic,
      opportunity: schema.opportunity,
      opportunity_product: schema.opportunityProduct,
      opportunity_stakeholder: schema.opportunityStakeholder,
      opportunity_competitor: schema.opportunityCompetitor,
      opportunity_stage_history: schema.opportunityStageHistory,
      activity: schema.activity,
      task: schema.task,
    };
    for (const [tableName, table] of Object.entries(drizzleTables)) {
      const dbColumns = await env.DB.prepare(`PRAGMA table_info(${tableName})`).all<TableInfoRow>();
      const drizzleColumns = Object.values(getTableColumns(table as never)).map(
        (column) => column.name,
      );
      expect(drizzleColumns.sort(), tableName).toEqual(
        dbColumns.results.map((row) => row.name).sort(),
      );

      const config = getTableConfig(table as never);
      const drizzleIndexNames = config.indexes.map((index) => index.config.name).filter(Boolean);
      if (drizzleIndexNames.length > 0) {
        const dbIndexes = await env.DB.prepare(`PRAGMA index_list(${tableName})`).all<IndexListRow>();
        const dbIndexNames = dbIndexes.results.map((row) => row.name);
        for (const indexName of drizzleIndexNames) {
          expect(dbIndexNames, tableName).toContain(indexName);
        }
      }
    }
  });

  it('keeps task foreign keys identical to the final physical model including service_case', async () => {
    const fks = await env.DB.prepare('PRAGMA foreign_key_list(task)').all<{
      table: string;
      from: string;
      to: string;
      on_delete: string;
    }>();
    const actual = fks.results
      .map(({ table, from, to, on_delete }) => ({ table, from, to, on_delete }))
      .sort((a, b) => a.from.localeCompare(b.from));
    const expected = [...SLICE02_FOREIGN_KEYS.task].sort((a, b) => a.from.localeCompare(b.from));
    expect(actual).toEqual(expected);
  });

  it('passes PRAGMA foreign_key_check after seed-free migrations', async () => {
    expect(await foreignKeyCheck(env.DB)).toEqual([]);
  });
});
