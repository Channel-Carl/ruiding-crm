import { sql } from 'drizzle-orm';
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
import { organizationUnit } from './organization';

export const researchTopic = sqliteTable(
  'research_topic',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    parentId: integer('parent_id').references((): AnySQLiteColumn => researchTopic.id, {
      onDelete: 'restrict',
    }),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    isActive: integer('is_active').notNull().default(1),
    sortOrder: integer('sort_order').notNull().default(0),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_research_topic_normalized_name').on(table.normalizedName),
    index('idx_topic_parent_active').on(
      table.parentId,
      table.isActive,
      table.sortOrder,
      table.name,
    ),
    check('research_topic_is_active', sql`${table.isActive} IN (0, 1)`),
    check('research_topic_row_version', sql`${table.rowVersion} >= 1`),
    check(
      'research_topic_parent_not_self',
      sql`${table.parentId} IS NULL OR ${table.parentId} != ${table.id}`,
    ),
  ],
);

export const organizationTopic = sqliteTable(
  'organization_topic',
  {
    organizationUnitId: integer('organization_unit_id')
      .notNull()
      .references(() => organizationUnit.id, { onDelete: 'cascade' }),
    researchTopicId: integer('research_topic_id')
      .notNull()
      .references(() => researchTopic.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
  },
  (table) => [
    primaryKey({ columns: [table.organizationUnitId, table.researchTopicId] }),
    index('idx_organization_topic_topic').on(table.researchTopicId),
  ],
);

export const contactTopic = sqliteTable(
  'contact_topic',
  {
    contactId: integer('contact_id')
      .notNull()
      .references(() => contact.id, { onDelete: 'cascade' }),
    researchTopicId: integer('research_topic_id')
      .notNull()
      .references(() => researchTopic.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
  },
  (table) => [
    primaryKey({ columns: [table.contactId, table.researchTopicId] }),
    index('idx_contact_topic_topic').on(table.researchTopicId),
  ],
);
