import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { account } from './account';

export const systemSetting = sqliteTable(
  'system_setting',
  {
    key: text('key').primaryKey(),
    valueJson: text('value_json').notNull(),
    description: text('description').notNull(),
    updatedByAccountId: integer('updated_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [check('system_setting_json', sql`json_valid(${table.valueJson})`)],
);

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id').references(() => account.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: integer('entity_id'),
    beforeJson: text('before_json'),
    afterJson: text('after_json'),
    reason: text('reason'),
    requestId: text('request_id').notNull(),
    ipHash: text('ip_hash'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_audit_entity').on(table.entityType, table.entityId, table.createdAt, table.id),
    index('idx_audit_account').on(table.accountId, table.createdAt, table.id),
    index('idx_audit_request').on(table.requestId),
    check(
      'audit_log_before_json',
      sql`${table.beforeJson} IS NULL OR json_valid(${table.beforeJson})`,
    ),
    check(
      'audit_log_after_json',
      sql`${table.afterJson} IS NULL OR json_valid(${table.afterJson})`,
    ),
  ],
);
