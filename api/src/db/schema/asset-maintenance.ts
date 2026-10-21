import { sql } from 'drizzle-orm';
import { sqliteTable, integer, text, index, check } from 'drizzle-orm/sqlite-core';
import { asset } from './asset';
import { product } from './product';
import { opportunity } from './sales-opportunity';
import { serviceCase } from './service';

export const assetMaintenancePlan = sqliteTable(
  'asset_maintenance_plan',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    assetId: integer('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    sourceProductId: integer('source_product_id').references(() => product.id, {
      onDelete: 'restrict',
    }),
    sourceConfigVersion: integer('source_config_version'),
    sourceOperationId: text('source_operation_id'),
    kind: text('kind').notNull(),
    intervalMonths: integer('interval_months'),
    enabled: integer('enabled').notNull().default(1),
    completedCycles: integer('completed_cycles').notNull().default(0),
    lastCompletedDate: text('last_completed_date'),
    followupStatus: text('followup_status').notNull().default('pending'),
    followupNote: text('followup_note'),
    deferredUntil: text('deferred_until'),
    opportunityId: integer('opportunity_id').references(() => opportunity.id, {
      onDelete: 'restrict',
    }),
    serviceCaseId: integer('service_case_id').references(() => serviceCase.id, {
      onDelete: 'restrict',
    }),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at'),
  },
  (table) => [
    index('idx_maintenance_asset_history').on(table.assetId),
    check('maintenance_source_version', sql`${table.sourceConfigVersion}>=1`),
    index('idx_maintenance_source_operation')
      .on(table.sourceOperationId)
      .where(sql`${table.sourceOperationId} IS NOT NULL`),
    index('idx_maintenance_asset')
      .on(table.assetId, table.id)
      .where(sql`${table.archivedAt} IS NULL`),
    index('idx_maintenance_active')
      .on(table.id)
      .where(sql`${table.archivedAt} IS NULL AND ${table.enabled}=1`),
    check('maintenance_title', sql`length(trim(${table.title})) BETWEEN 1 AND 100`),
    check('maintenance_kind', sql`${table.kind} IN ('consumable','calibration')`),
    check('maintenance_interval', sql`${table.intervalMonths} BETWEEN 1 AND 240`),
    check('maintenance_enabled', sql`${table.enabled} IN (0,1)`),
    check('maintenance_cycles', sql`${table.completedCycles} BETWEEN 0 AND 1000`),
    check('maintenance_version', sql`${table.rowVersion} >= 1`),
    check(
      'maintenance_followup',
      sql`${table.followupStatus} IN ('pending','contacted','deferred','not_needed')`,
    ),
  ],
);
