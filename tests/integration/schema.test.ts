import { env } from 'cloudflare:workers';
import { getTableColumns } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../../api/src/db/schema';
import {
  ACCOUNT_COLUMNS,
  SLICE01_INDEXES,
  SLICE01_TABLES,
  SLICE02_INDEXES,
  SLICE02_TABLES,
  SLICE03_INDEXES,
  SLICE03_TABLES,
  SLICE04_INDEXES,
  SLICE04_TABLES,
  SUPPLY_CHAIN_TABLES,
  MAINTENANCE_TABLES,
} from '../fixtures/slice01-schema';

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
  acquisition_run: schema.acquisitionRun,
  acquisition_trace: schema.acquisitionTrace,
  acquisition_candidate: schema.acquisitionCandidate,
  acquisition_observation: schema.acquisitionObservation,
  acquisition_source: schema.acquisitionSource,
  acquisition_group: schema.acquisitionGroup,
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
  opportunity: schema.opportunity,
  opportunity_product: schema.opportunityProduct,
  opportunity_stakeholder: schema.opportunityStakeholder,
  opportunity_competitor: schema.opportunityCompetitor,
  opportunity_stage_history: schema.opportunityStageHistory,
  activity: schema.activity,
  task: schema.task,
  business_number_counter: schema.businessNumberCounter,
  contract: schema.contract,
  contract_opportunity: schema.contractOpportunity,
  contract_party: schema.contractParty,
  contract_item: schema.contractItem,
  payment_installment: schema.paymentInstallment,
  payment_receipt: schema.paymentReceipt,
  contract_shipment: schema.contractShipment,
  job_run: schema.jobRun,
  asset: schema.asset,
  asset_history: schema.assetHistory,
  service_case: schema.serviceCase,
  service_case_asset: schema.serviceCaseAsset,
  service_action: schema.serviceAction,
  service_part: schema.servicePart,
  notification: schema.notification,
} as Record<string, unknown>;

describe('slice 1 schema', () => {
  it('creates exactly the foundation and slice-2 tables', async () => {
    const rows = await env.DB.prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE '_cf_%'
         AND name != 'd1_migrations'
       ORDER BY name`,
    ).all<{ name: string }>();
    const expected = [
      ...SLICE01_TABLES,
      ...SLICE02_TABLES,
      ...SLICE03_TABLES,
      ...SLICE04_TABLES,
      ...SUPPLY_CHAIN_TABLES,
      ...MAINTENANCE_TABLES,
      // 0038 and 0041 are additive migrations; keep the exact-table assertion current.
      'system_feedback',
      'system_release_read',
      'acquisition_run',
      'acquisition_trace',
      'acquisition_candidate',
      'acquisition_observation',
      'acquisition_source',
      'acquisition_group',
    ];
    expect(rows.results.map((row) => row.name).sort()).toEqual(expected.sort());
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
    for (const indexName of [
      ...SLICE01_INDEXES,
      ...SLICE02_INDEXES,
      ...SLICE03_INDEXES,
      ...SLICE04_INDEXES,
    ]) {
      expect(names).toContain(indexName);
    }
  });

  it('keeps Drizzle column names aligned with the migrated database', async () => {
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
        const dbIndexes = await env.DB.prepare(
          `PRAGMA index_list(${tableName})`,
        ).all<IndexListRow>();
        const dbIndexNames = dbIndexes.results.map((row) => row.name);
        for (const indexName of drizzleIndexNames) {
          expect(dbIndexNames, tableName).toContain(indexName);
        }
      }
    }
  });
});
