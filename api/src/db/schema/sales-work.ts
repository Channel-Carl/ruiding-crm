import { desc, sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { contact } from './contact';
import { organizationUnit } from './organization';
import { researchProject } from './sales-project';
import { procurementNeed } from './sales-need';
import { opportunity } from './sales-opportunity';
import { serviceCase } from './service';

export const activity = sqliteTable(
  'activity',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    type: text('type').notNull(),
    occurredAt: text('occurred_at').notNull(),
    organizationUnitId: integer('organization_unit_id').references(() => organizationUnit.id, {
      onDelete: 'restrict',
    }),
    contactId: integer('contact_id').references(() => contact.id, { onDelete: 'restrict' }),
    researchProjectId: integer('research_project_id').references(() => researchProject.id, {
      onDelete: 'restrict',
    }),
    procurementNeedId: integer('procurement_need_id').references(() => procurementNeed.id, {
      onDelete: 'restrict',
    }),
    opportunityId: integer('opportunity_id').references(() => opportunity.id, {
      onDelete: 'restrict',
    }),
    subject: text('subject').notNull(),
    content: text('content').notNull(),
    outcome: text('outcome'),
    isMeaningfulProgress: integer('is_meaningful_progress').notNull().default(0),
    createdByAccountId: integer('created_by_account_id')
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
    index('idx_activity_opportunity').on(table.opportunityId, desc(table.occurredAt), desc(table.id)),
    index('idx_activity_org').on(table.organizationUnitId, desc(table.occurredAt), desc(table.id)),
    index('idx_activity_contact').on(table.contactId, desc(table.occurredAt), desc(table.id)),
    index('idx_activity_project').on(table.researchProjectId, desc(table.occurredAt), desc(table.id)),
    index('idx_activity_need').on(table.procurementNeedId, desc(table.occurredAt), desc(table.id)),
    index('idx_activity_creator').on(table.createdByAccountId, table.occurredAt),
    check(
      'activity_type',
      sql`${table.type} IN ('phone','wechat','email','visit','demo','proposal','meeting','tender','contract','delivery','service','note')`,
    ),
    check('activity_meaningful_flag', sql`${table.isMeaningfulProgress} IN (0, 1)`),
    check('activity_row_version', sql`${table.rowVersion} >= 1`),
    check(
      'activity_business_link_required',
      sql`${table.organizationUnitId} IS NOT NULL OR ${table.contactId} IS NOT NULL
        OR ${table.researchProjectId} IS NOT NULL OR ${table.procurementNeedId} IS NOT NULL
        OR ${table.opportunityId} IS NOT NULL`,
    ),
    check(
      'activity_meaningful_requires_opportunity',
      sql`${table.isMeaningfulProgress} = 0 OR ${table.opportunityId} IS NOT NULL`,
    ),
  ],
);

export const task = sqliteTable(
  'task',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    title: text('title').notNull(),
    description: text('description'),
    assigneeAccountId: integer('assignee_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    dueAt: text('due_at').notNull(),
    priority: text('priority').notNull().default('normal'),
    status: text('status').notNull().default('pending'),
    completedAt: text('completed_at'),
    organizationUnitId: integer('organization_unit_id').references(() => organizationUnit.id, {
      onDelete: 'restrict',
    }),
    contactId: integer('contact_id').references(() => contact.id, { onDelete: 'restrict' }),
    procurementNeedId: integer('procurement_need_id').references(() => procurementNeed.id, {
      onDelete: 'restrict',
    }),
    opportunityId: integer('opportunity_id').references(() => opportunity.id, {
      onDelete: 'restrict',
    }),
    serviceCaseId: integer('service_case_id').references(() => serviceCase.id, {
      onDelete: 'restrict',
    }),
    sourceActivityId: integer('source_activity_id').references(
      (): AnySQLiteColumn => activity.id,
      { onDelete: 'set null' },
    ),
    createdByAccountId: integer('created_by_account_id')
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
    index('idx_task_assignee_open')
      .on(table.assigneeAccountId, table.dueAt, table.priority, table.id)
      .where(sql`${table.archivedAt} IS NULL AND ${table.status} = 'pending'`),
    index('idx_task_opportunity').on(table.opportunityId, table.status, table.dueAt),
    index('idx_task_service').on(table.serviceCaseId, table.status, table.dueAt),
    check('task_priority', sql`${table.priority} IN ('low','normal','high','urgent')`),
    check('task_status', sql`${table.status} IN ('pending','completed','cancelled')`),
    check('task_row_version', sql`${table.rowVersion} >= 1`),
    check(
      'task_business_link_required',
      sql`${table.organizationUnitId} IS NOT NULL OR ${table.contactId} IS NOT NULL
        OR ${table.procurementNeedId} IS NOT NULL OR ${table.opportunityId} IS NOT NULL
        OR ${table.serviceCaseId} IS NOT NULL`,
    ),
    check(
      'task_completed_requires_completed_at',
      sql`(${table.status} = 'completed') = (${table.completedAt} IS NOT NULL)`,
    ),
  ],
);
