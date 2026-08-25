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

export const researchProject = sqliteTable(
  'research_project',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    organizationUnitId: integer('organization_unit_id')
      .notNull()
      .references(() => organizationUnit.id, { onDelete: 'restrict' }),
    leaderContactId: integer('leader_contact_id').references(() => contact.id, {
      onDelete: 'set null',
    }),
    name: text('name').notNull(),
    projectType: text('project_type').notNull(),
    fundingSource: text('funding_source'),
    projectCode: text('project_code'),
    status: text('status').notNull(),
    budgetCents: integer('budget_cents'),
    startDate: text('start_date'),
    endDate: text('end_date'),
    ownerAccountId: integer('owner_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    description: text('description'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at'),
    archivedByAccountId: integer('archived_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
  },
  (table) => [
    index('idx_project_org_active').on(table.organizationUnitId, table.status, table.archivedAt),
    index('idx_project_owner_status').on(table.ownerAccountId, table.status, table.archivedAt),
    index('idx_project_code')
      .on(table.projectCode)
      .where(sql`${table.projectCode} IS NOT NULL`),
    check(
      'research_project_type',
      sql`${table.projectType} IN ('fund','key_laboratory','platform','research','other')`,
    ),
    check(
      'research_project_status',
      sql`${table.status} IN ('planning','applying','approved','active','completed','cancelled')`,
    ),
    check('research_project_budget_non_negative', sql`${table.budgetCents} IS NULL OR ${table.budgetCents} >= 0`),
    check('research_project_row_version', sql`${table.rowVersion} >= 1`),
    check(
      'research_project_date_order',
      sql`${table.endDate} IS NULL OR ${table.startDate} IS NULL OR ${table.endDate} >= ${table.startDate}`,
    ),
  ],
);

export const researchProjectTopic = sqliteTable(
  'research_project_topic',
  {
    researchProjectId: integer('research_project_id')
      .notNull()
      .references(() => researchProject.id, { onDelete: 'cascade' }),
    researchTopicId: integer('research_topic_id')
      .notNull()
      .references(() => researchTopic.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
  },
  (table) => [
    primaryKey({ columns: [table.researchProjectId, table.researchTopicId] }),
    index('idx_research_project_topic_topic').on(table.researchTopicId),
  ],
);
