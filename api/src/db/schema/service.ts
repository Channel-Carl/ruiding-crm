import { desc, sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { contact } from './contact';
import { product } from './product';
import { asset } from './asset';

export const serviceCase = sqliteTable(
  'service_case',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    caseNo: text('case_no').notNull(),
    legacyContractNo: text('legacy_contract_no'),
    assetId: integer('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'restrict' }),
    relatedCaseId: integer('related_case_id').references((): AnySQLiteColumn => serviceCase.id, {
      onDelete: 'restrict',
    }),
    reportedByContactId: integer('reported_by_contact_id').references(() => contact.id, {
      onDelete: 'set null',
    }),
    type: text('type').notNull(),
    priority: text('priority').notNull().default('normal'),
    status: text('status').notNull().default('new'),
    subject: text('subject').notNull(),
    problemDescription: text('problem_description').notNull(),
    ownerAccountId: integer('owner_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    reportedAt: text('reported_at').notNull(),
    scheduledAt: text('scheduled_at'),
    province: text('province'),
    city: text('city'),
    address: text('address'),
    isOnline: integer('is_online'),
    resolvedAt: text('resolved_at'),
    closedAt: text('closed_at'),
    chargeType: text('charge_type').notNull().default('undecided'),
    estimatedFeeCents: integer('estimated_fee_cents'),
    actualFeeCents: integer('actual_fee_cents'),
    resolution: text('resolution'),
    cancelReason: text('cancel_reason'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at'),
    archivedByAccountId: integer('archived_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
  },
  (table) => [
    uniqueIndex('uq_service_case_no').on(table.caseNo),
    check(
      'service_case_no_format',
      sql`length(${table.caseNo}) = 11 AND ${table.caseNo} LIKE 'SV%' AND substr(${table.caseNo}, 3, 9) GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'`,
    ),
    index('idx_case_asset').on(table.assetId, desc(table.reportedAt), desc(table.id)),
    index('idx_case_open_owner')
      .on(table.ownerAccountId, table.status, table.priority, table.reportedAt)
      .where(sql`${table.archivedAt} IS NULL AND ${table.status} NOT IN ('closed','cancelled')`),
    index('idx_case_schedule')
      .on(table.ownerAccountId, table.scheduledAt)
      .where(
        sql`${table.archivedAt} IS NULL AND ${table.scheduledAt} IS NOT NULL AND ${table.status} NOT IN ('closed','cancelled')`,
      ),
    check(
      'service_case_type',
      sql`${table.type} IN ('repair','maintenance','calibration','consumable','installation','training','inspection','other')`,
    ),
    check('service_case_priority', sql`${table.priority} IN ('low','normal','high','urgent')`),
    check(
      'service_case_status',
      sql`${table.status} IN ('new','diagnosing','waiting_customer','waiting_part','scheduled','in_progress','resolved','closed','cancelled')`,
    ),
    check(
      'service_case_charge_type',
      sql`${table.chargeType} IN ('warranty','paid','free_service','undecided')`,
    ),
    check(
      'service_case_fees_nonneg',
      sql`(${table.estimatedFeeCents} IS NULL OR ${table.estimatedFeeCents} >= 0) AND (${table.actualFeeCents} IS NULL OR ${table.actualFeeCents} >= 0)`,
    ),
    check('service_case_row_version', sql`${table.rowVersion} >= 1`),
    check('service_case_is_online', sql`${table.isOnline} IS NULL OR ${table.isOnline} IN (0, 1)`),
    check(
      'service_case_related_not_self',
      sql`${table.relatedCaseId} IS NULL OR ${table.relatedCaseId} != ${table.id}`,
    ),
    check(
      'service_case_status_fields',
      sql`CASE ${table.status}
        WHEN 'resolved' THEN ${table.resolvedAt} IS NOT NULL AND ${table.resolution} IS NOT NULL AND ${table.closedAt} IS NULL
        WHEN 'closed' THEN ${table.resolvedAt} IS NOT NULL AND ${table.closedAt} IS NOT NULL AND ${table.resolution} IS NOT NULL
        WHEN 'cancelled' THEN ${table.cancelReason} IS NOT NULL
        ELSE ${table.closedAt} IS NULL
      END`,
    ),
  ],
);

export const serviceCaseAsset = sqliteTable(
  'service_case_asset',
  {
    serviceCaseId: integer('service_case_id')
      .notNull()
      .references(() => serviceCase.id, { onDelete: 'restrict' }),
    assetId: integer('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'restrict' }),
    seqNo: integer('seq_no').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.serviceCaseId, table.assetId] }),
    uniqueIndex('uq_service_case_asset_seq').on(table.serviceCaseId, table.seqNo),
    index('idx_service_case_asset_asset').on(table.assetId, table.serviceCaseId),
    check('service_case_asset_seq_positive', sql`${table.seqNo} > 0`),
  ],
);

export const serviceAction = sqliteTable(
  'service_action',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    serviceCaseId: integer('service_case_id')
      .notNull()
      .references(() => serviceCase.id, { onDelete: 'restrict' }),
    actionAt: text('action_at').notNull(),
    handlerAccountId: integer('handler_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    actionType: text('action_type').notNull(),
    description: text('description').notNull(),
    result: text('result'),
    nextAction: text('next_action'),
    voidedAt: text('voided_at'),
    voidedByAccountId: integer('voided_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
    voidReason: text('void_reason'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_service_action_case').on(table.serviceCaseId, desc(table.actionAt), desc(table.id)),
    check(
      'service_action_type',
      sql`${table.actionType} IN ('diagnosis','communication','onsite','remote','repair','calibration','training','shipment','note','other')`,
    ),
    check(
      'service_action_void_group',
      sql`(${table.voidedAt} IS NULL AND ${table.voidedByAccountId} IS NULL AND ${table.voidReason} IS NULL)
        OR (${table.voidedAt} IS NOT NULL AND ${table.voidedByAccountId} IS NOT NULL AND ${table.voidReason} IS NOT NULL)`,
    ),
  ],
);

export const servicePart = sqliteTable(
  'service_part',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    serviceCaseId: integer('service_case_id')
      .notNull()
      .references(() => serviceCase.id, { onDelete: 'restrict' }),
    productId: integer('product_id').references(() => product.id, { onDelete: 'restrict' }),
    partName: text('part_name').notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceCents: integer('unit_price_cents').notNull().default(0),
    amountCents: integer('amount_cents').notNull().default(0),
    remark: text('remark'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_service_part_case').on(table.serviceCaseId, table.id),
    check('service_part_quantity_positive', sql`${table.quantity} > 0`),
    check('service_part_unit_price_nonneg', sql`${table.unitPriceCents} >= 0`),
    check('service_part_amount_nonneg', sql`${table.amountCents} >= 0`),
    check(
      'service_part_amount_math',
      sql`${table.amountCents} = ${table.quantity} * ${table.unitPriceCents}`,
    ),
  ],
);

export const notification = sqliteTable(
  'notification',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    recipientAccountId: integer('recipient_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    type: text('type').notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: integer('entity_id'),
    dedupKey: text('dedup_key').notNull(),
    remindAt: text('remind_at').notNull(),
    readAt: text('read_at'),
    resolvedAt: text('resolved_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_notification_dedup').on(table.recipientAccountId, table.dedupKey),
    index('idx_notification_unread')
      .on(table.recipientAccountId, desc(table.remindAt), desc(table.id))
      .where(sql`${table.readAt} IS NULL AND ${table.resolvedAt} IS NULL`),
    index('idx_notification_recipient').on(
      table.recipientAccountId,
      desc(table.createdAt),
      desc(table.id),
    ),
    index('idx_notification_entity').on(table.entityType, table.entityId),
    check(
      'notification_type',
      sql`${table.type} IN ('warranty_expiry','payment_overdue','task_due','opportunity_stale','opportunity_no_next_action','service_schedule','system','maintenance_due')`,
    ),
    check(
      'notification_entity_type',
      sql`${table.entityType} IN ('asset','payment_installment','task','opportunity','service_case','system')`,
    ),
    check(
      'notification_entity_required_unless_system',
      sql`${table.entityType} = 'system' OR ${table.entityId} IS NOT NULL`,
    ),
  ],
);
