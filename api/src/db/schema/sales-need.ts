import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { contact } from './contact';
import { organizationUnit } from './organization';
import { researchTopic } from './research';
import { researchProject } from './sales-project';

export const procurementNeed = sqliteTable(
  'procurement_need',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    researchProjectId: integer('research_project_id').references(() => researchProject.id, {
      onDelete: 'restrict',
    }),
    organizationUnitId: integer('organization_unit_id')
      .notNull()
      .references(() => organizationUnit.id, { onDelete: 'restrict' }),
    primaryContactId: integer('primary_contact_id').references(() => contact.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    researchPurpose: text('research_purpose'),
    technicalRequirements: text('technical_requirements'),
    budgetSource: text('budget_source'),
    budgetStatus: text('budget_status').notNull().default('unknown'),
    budgetCents: integer('budget_cents'),
    budgetExpectedDate: text('budget_expected_date'),
    expectedPurchaseDate: text('expected_purchase_date'),
    procurementMethod: text('procurement_method').notNull().default('undecided'),
    status: text('status').notNull().default('identified'),
    fulfillmentResult: text('fulfillment_result'),
    fulfilledDate: text('fulfilled_date'),
    currentBlocker: text('current_blocker'),
    ownerAccountId: integer('owner_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at'),
    archivedByAccountId: integer('archived_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
  },
  (table) => [
    index('idx_need_org_status').on(table.organizationUnitId, table.status, table.archivedAt),
    index('idx_need_owner_status').on(table.ownerAccountId, table.status, table.archivedAt),
    index('idx_need_budget_purchase').on(
      table.budgetStatus,
      table.expectedPurchaseDate,
      table.archivedAt,
    ),
    index('idx_need_active_purchase')
      .on(table.expectedPurchaseDate, table.ownerAccountId)
      .where(sql`${table.archivedAt} IS NULL AND ${table.status} IN ('identified','validating','active')`),
    check(
      'procurement_need_budget_status',
      sql`${table.budgetStatus} IN ('unknown','applying','pending','approved','available','insufficient','cancelled')`,
    ),
    check(
      'procurement_need_budget_non_negative',
      sql`${table.budgetCents} IS NULL OR ${table.budgetCents} >= 0`,
    ),
    check(
      'procurement_need_method',
      sql`${table.procurementMethod} IN ('undecided','direct','inquiry','competitive','tender','other')`,
    ),
    check(
      'procurement_need_status',
      sql`${table.status} IN ('identified','validating','active','fulfilled','cancelled')`,
    ),
    check(
      'procurement_need_fulfillment_result',
      sql`${table.fulfillmentResult} IS NULL OR ${table.fulfillmentResult} IN ('our_win','competitor_win','no_purchase','other')`,
    ),
    check('procurement_need_row_version', sql`${table.rowVersion} >= 1`),
    check(
      'procurement_need_fulfilled_requires_result',
      sql`(${table.status} = 'fulfilled') = (${table.fulfillmentResult} IS NOT NULL)`,
    ),
    check(
      'procurement_need_fulfilled_requires_date',
      sql`(${table.status} = 'fulfilled') = (${table.fulfilledDate} IS NOT NULL)`,
    ),
  ],
);

export const procurementNeedTopic = sqliteTable(
  'procurement_need_topic',
  {
    procurementNeedId: integer('procurement_need_id')
      .notNull()
      .references(() => procurementNeed.id, { onDelete: 'cascade' }),
    researchTopicId: integer('research_topic_id')
      .notNull()
      .references(() => researchTopic.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
  },
  (table) => [
    primaryKey({ columns: [table.procurementNeedId, table.researchTopicId] }),
    index('idx_procurement_need_topic_topic').on(table.researchTopicId),
  ],
);
