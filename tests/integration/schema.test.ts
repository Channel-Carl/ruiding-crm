import { env } from 'cloudflare:workers';
import { getTableColumns } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../../api/src/db/schema';
import { ACCOUNT_COLUMNS, SLICE01_INDEXES, SLICE01_TABLES } from '../fixtures/slice01-schema';

interface TableInfoRow {
  name: string;
  type: string;
  notnull: number;
  pk: number;
}

interface IndexListRow {
  name: string;
}

const drizzleTables = {
  account: schema.account,
  account_permission: schema.accountPermission,
  session: schema.session,
  login_attempt: schema.loginAttempt,
  system_setting: schema.systemSetting,
  organization_unit: schema.organizationUnit,
  organization_alias: schema.organizationAlias,
  contact: schema.contact,
  contact_affiliation: schema.contactAffiliation,
  entity_merge_map: schema.entityMergeMap,
  research_topic: schema.researchTopic,
  organization_topic: schema.organizationTopic,
  contact_topic: schema.contactTopic,
  product: schema.product,
  audit_log: schema.auditLog,
};

describe('slice 1 schema', () => {
  it('creates exactly the foundation tables', async () => {
    const rows = await env.DB.prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE '_cf_%'
         AND name != 'd1_migrations'
       ORDER BY name`,
    ).all<{ name: string }>();
    expect(rows.results.map((row) => row.name).sort()).toEqual([...SLICE01_TABLES].sort());
  });

  it('matches account columns with the physical model', async () => {
    const info = await env.DB.prepare('PRAGMA table_info(account)').all<TableInfoRow>();
    expect(info.results.map((row) => row.name)).toEqual([...ACCOUNT_COLUMNS]);
  });

  it('has every named index from the physical model', async () => {
    const rows = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'`,
    ).all<IndexListRow>();
    const names = rows.results.map((row) => row.name);
    for (const indexName of SLICE01_INDEXES) {
      expect(names).toContain(indexName);
    }
  });

  it('keeps Drizzle column names aligned with the migrated database', async () => {
    for (const [tableName, table] of Object.entries(drizzleTables)) {
      const dbColumns = await env.DB.prepare(`PRAGMA table_info(${tableName})`).all<TableInfoRow>();
      const drizzleColumns = Object.values(getTableColumns(table)).map((column) => column.name);
      expect(drizzleColumns.sort(), tableName).toEqual(
        dbColumns.results.map((row) => row.name).sort(),
      );

      const config = getTableConfig(table);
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
});
