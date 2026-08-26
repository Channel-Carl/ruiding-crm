import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { organizationUnit } from './organization';

export const contact = sqliteTable(
  'contact',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    title: text('title'),
    phone: text('phone'),
    phoneNormalized: text('phone_normalized'),
    email: text('email'),
    emailNormalized: text('email_normalized'),
    wechat: text('wechat'),
    officeAddress: text('office_address'),
    profileSummary: text('profile_summary'),
    ownerAccountId: integer('owner_account_id').references(() => account.id, {
      onDelete: 'set null',
    }),
    lastContactAt: text('last_contact_at'),
    remark: text('remark'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at'),
    archivedByAccountId: integer('archived_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
  },
  (table) => [
    index('idx_contact_name_active').on(table.name, table.archivedAt),
    index('idx_contact_phone_active')
      .on(table.phoneNormalized, table.archivedAt)
      .where(sql`${table.phoneNormalized} IS NOT NULL`),
    index('idx_contact_email_active')
      .on(table.emailNormalized, table.archivedAt)
      .where(sql`${table.emailNormalized} IS NOT NULL`),
    index('idx_contact_owner_last').on(table.ownerAccountId, table.lastContactAt, table.archivedAt),
    check('contact_row_version', sql`${table.rowVersion} >= 1`),
  ],
);

export const contactAffiliation = sqliteTable(
  'contact_affiliation',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    contactId: integer('contact_id')
      .notNull()
      .references(() => contact.id, { onDelete: 'restrict' }),
    organizationUnitId: integer('organization_unit_id')
      .notNull()
      .references(() => organizationUnit.id, { onDelete: 'restrict' }),
    position: text('position'),
    isPrimary: integer('is_primary').notNull().default(0),
    startDate: text('start_date'),
    endDate: text('end_date'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_contact_affiliation_span').on(
      table.contactId,
      table.organizationUnitId,
      table.startDate,
    ),
    uniqueIndex('uq_contact_current_primary')
      .on(table.contactId)
      .where(sql`${table.isPrimary} = 1 AND ${table.endDate} IS NULL`),
    index('idx_affiliation_org_current').on(
      table.organizationUnitId,
      table.endDate,
      table.contactId,
    ),
    index('idx_affiliation_contact_current').on(table.contactId, table.endDate),
    check('contact_affiliation_is_primary', sql`${table.isPrimary} IN (0, 1)`),
    check(
      'contact_affiliation_dates',
      sql`${table.endDate} IS NULL OR ${table.startDate} IS NULL OR ${table.endDate} >= ${table.startDate}`,
    ),
  ],
);

export const entityMergeMap = sqliteTable(
  'entity_merge_map',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    entityType: text('entity_type').notNull(),
    sourceId: integer('source_id').notNull(),
    targetId: integer('target_id').notNull(),
    reason: text('reason').notNull(),
    mergedByAccountId: integer('merged_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    mergedAt: text('merged_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_entity_merge_source').on(table.entityType, table.sourceId),
    check(
      'entity_merge_map_type',
      sql`${table.entityType} IN ('organization_unit','contact','asset','procurement_need')`,
    ),
  ],
);
