import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { account } from './account';

export const organizationUnit = sqliteTable(
  'organization_unit',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    parentId: integer('parent_id').references((): AnySQLiteColumn => organizationUnit.id, {
      onDelete: 'restrict',
    }),
    type: text('type').notNull(),
    name: text('name').notNull(),
    shortName: text('short_name'),
    normalizedName: text('normalized_name').notNull(),
    province: text('province'),
    city: text('city'),
    address: text('address'),
    website: text('website'),
    importance: text('importance').notNull().default('normal'),
    isInternal: integer('is_internal').notNull().default(0),
    ownerAccountId: integer('owner_account_id').references(() => account.id, {
      onDelete: 'set null',
    }),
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
    index('idx_org_parent_active').on(table.parentId, table.archivedAt, table.name),
    index('idx_org_normalized_active').on(table.normalizedName, table.archivedAt),
    index('idx_org_type_region_active').on(table.type, table.province, table.city, table.archivedAt),
    index('idx_org_owner_active').on(table.ownerAccountId, table.archivedAt),
    index('idx_org_importance_active')
      .on(table.importance, table.archivedAt)
      .where(sql`${table.archivedAt} IS NULL`),
    check(
      'organization_unit_type',
      sql`${table.type} IN ('university','research_institute','academy','college','department','laboratory','research_group','station','enterprise','government','other')`,
    ),
    check('organization_unit_importance', sql`${table.importance} IN ('key','normal','low')`),
    check('organization_unit_is_internal', sql`${table.isInternal} IN (0, 1)`),
    check('organization_unit_row_version', sql`${table.rowVersion} >= 1`),
    check(
      'organization_unit_parent_not_self',
      sql`${table.parentId} IS NULL OR ${table.parentId} != ${table.id}`,
    ),
  ],
);

export const organizationAlias = sqliteTable(
  'organization_alias',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    organizationUnitId: integer('organization_unit_id')
      .notNull()
      .references(() => organizationUnit.id, { onDelete: 'cascade' }),
    alias: text('alias').notNull(),
    normalizedAlias: text('normalized_alias').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_organization_alias_org_normalized').on(
      table.organizationUnitId,
      table.normalizedAlias,
    ),
    index('idx_org_alias_normalized').on(table.normalizedAlias),
  ],
);
