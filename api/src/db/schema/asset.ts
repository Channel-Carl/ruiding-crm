import { desc, sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { contractItem } from './contract';
import { contact } from './contact';
import { organizationUnit } from './organization';
import { product } from './product';

export const jobRun = sqliteTable(
  'job_run',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    jobName: text('job_name').notNull(),
    scheduledFor: text('scheduled_for').notNull(),
    status: text('status').notNull(),
    processedCount: integer('processed_count').notNull().default(0),
    createdCount: integer('created_count').notNull().default(0),
    resolvedCount: integer('resolved_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    errorSummary: text('error_summary'),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
  },
  (table) => [
    uniqueIndex('uq_job_run_scheduled').on(table.jobName, table.scheduledFor),
    index('idx_job_run_started').on(desc(table.startedAt)),
    check('job_run_status', sql`${table.status} IN ('running','success','partial','failed')`),
    check('job_run_processed_nonneg', sql`${table.processedCount} >= 0`),
    check('job_run_created_nonneg', sql`${table.createdCount} >= 0`),
    check('job_run_resolved_nonneg', sql`${table.resolvedCount} >= 0`),
    check('job_run_failed_nonneg', sql`${table.failedCount} >= 0`),
  ],
);

export const asset = sqliteTable(
  'asset',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sourceType: text('source_type').notNull(),
    contractItemId: integer('contract_item_id').references(() => contractItem.id, { onDelete: 'restrict' }),
    productId: integer('product_id').references(() => product.id, { onDelete: 'restrict' }),
    brand: text('brand').notNull(),
    brandNormalized: text('brand_normalized').notNull(),
    model: text('model').notNull(),
    modelNormalized: text('model_normalized').notNull(),
    serialNo: text('serial_no'),
    serialNoNormalized: text('serial_no_normalized'),
    ownerOrganizationUnitId: integer('owner_organization_unit_id')
      .notNull()
      .references(() => organizationUnit.id, { onDelete: 'restrict' }),
    installedOrganizationUnitId: integer('installed_organization_unit_id')
      .notNull()
      .references(() => organizationUnit.id, { onDelete: 'restrict' }),
    custodianContactId: integer('custodian_contact_id').references(() => contact.id, { onDelete: 'set null' }),
    quantity: integer('quantity').notNull().default(1),
    purchaseDate: text('purchase_date'),
    deliveryDate: text('delivery_date'),
    installDate: text('install_date'),
    acceptanceDate: text('acceptance_date'),
    warrantyStartDate: text('warranty_start_date'),
    warrantyUntil: text('warranty_until'),
    lifecycleStatus: text('lifecycle_status').notNull().default('active'),
    serviceOwnerAccountId: integer('service_owner_account_id').references(() => account.id, { onDelete: 'set null' }),
    lastServiceDate: text('last_service_date'),
    nextServiceDueDate: text('next_service_due_date'),
    conditionNote: text('condition_note'),
    remark: text('remark'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at'),
    archivedByAccountId: integer('archived_by_account_id').references(() => account.id, { onDelete: 'restrict' }),
  },
  (table) => [
    uniqueIndex('uq_asset_serial')
      .on(table.brandNormalized, table.serialNoNormalized)
      .where(sql`${table.serialNoNormalized} IS NOT NULL AND ${table.archivedAt} IS NULL`),
    index('idx_asset_installed_org').on(table.installedOrganizationUnitId, table.lifecycleStatus, table.archivedAt),
    index('idx_asset_owner_org').on(table.ownerOrganizationUnitId, table.lifecycleStatus, table.archivedAt),
    index('idx_asset_product').on(table.productId, table.lifecycleStatus, table.archivedAt),
    index('idx_asset_warranty')
      .on(table.warrantyUntil, table.serviceOwnerAccountId)
      .where(sql`${table.archivedAt} IS NULL AND ${table.warrantyUntil} IS NOT NULL AND ${table.lifecycleStatus} != 'retired'`),
    index('idx_asset_service_due')
      .on(table.nextServiceDueDate, table.serviceOwnerAccountId)
      .where(sql`${table.archivedAt} IS NULL AND ${table.nextServiceDueDate} IS NOT NULL`),
    check('asset_source_type', sql`${table.sourceType} IN ('our_contract','competitor','customer_reported','unknown')`),
    check('asset_lifecycle_status', sql`${table.lifecycleStatus} IN ('planned','delivering','installing','active','repairing','idle','transferred','retired')`),
    check('asset_row_version', sql`${table.rowVersion} >= 1`),
    check('asset_our_contract_needs_item', sql`${table.sourceType} != 'our_contract' OR ${table.contractItemId} IS NOT NULL`),
    check('asset_serial_implies_quantity_one', sql`${table.serialNoNormalized} IS NULL OR ${table.quantity} = 1`),
    check('asset_warranty_order', sql`${table.warrantyUntil} IS NULL OR (${table.warrantyStartDate} IS NOT NULL AND ${table.warrantyUntil} >= ${table.warrantyStartDate})`),
   ],
);

export const assetHistory = sqliteTable(
  'asset_history',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    assetId: integer('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'restrict' }),
    eventType: text('event_type').notNull(),
    eventDate: text('event_date').notNull(),
    fromOrganizationUnitId: integer('from_organization_unit_id').references(() => organizationUnit.id, { onDelete: 'restrict' }),
    toOrganizationUnitId: integer('to_organization_unit_id').references(() => organizationUnit.id, { onDelete: 'restrict' }),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    description: text('description').notNull(),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_asset_history_asset').on(table.assetId, desc(table.eventDate), desc(table.id)),
    check('asset_history_event_type', sql`${table.eventType} IN ('created','delivery','installation','acceptance','transfer','status_change','service_summary','retirement','correction')`),
  ],
);
