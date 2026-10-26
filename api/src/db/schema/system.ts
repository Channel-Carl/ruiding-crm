import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  uniqueIndex,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { account } from './account';

export const systemReleaseRead = sqliteTable(
  'system_release_read',
  {
    accountId: integer('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    releaseId: text('release_id').notNull(),
    readAt: text('read_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.releaseId] }),
    check('release_id_length', sql`length(${t.releaseId}) BETWEEN 1 AND 64`),
  ],
);

export const systemFeedback = sqliteTable(
  'system_feedback',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    clientRequestId: text('client_request_id').notNull(),
    requestDigest: text('request_digest').notNull(),
    type: text('type').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    status: text('status').notNull().default('pending'),
    adminReply: text('admin_reply'),
    handledByAccountId: integer('handled_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
    handledAt: text('handled_at'),
    breadcrumbsJson: text('breadcrumbs_json'),
    diagnosticsClearedAt: text('diagnostics_cleared_at'),
    clientBuildId: text('client_build_id').notNull(),
    serverBuildId: text('server_build_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_feedback_request').on(t.accountId, t.clientRequestId),
    index('idx_feedback_owner_created').on(t.accountId, t.createdAt, t.id),
    index('idx_feedback_status_created').on(t.status, t.createdAt, t.id),
    check('feedback_type', sql`${t.type} IN ('bug','feature','ui')`),
    check('feedback_status', sql`${t.status} IN ('pending','in_progress','resolved','rejected')`),
    check('feedback_title', sql`length(trim(${t.title})) BETWEEN 1 AND 100`),
    check('feedback_description', sql`length(trim(${t.description})) BETWEEN 1 AND 5000`),
    check('feedback_reply', sql`${t.adminReply} IS NULL OR length(${t.adminReply}) <= 3000`),
    check(
      'feedback_terminal_reply',
      sql`${t.status} NOT IN ('resolved','rejected') OR length(trim(COALESCE(${t.adminReply},''))) > 0`,
    ),
    check(
      'feedback_diagnostics',
      sql`${t.breadcrumbsJson} IS NULL OR (json_valid(${t.breadcrumbsJson}) AND length(CAST(${t.breadcrumbsJson} AS BLOB)) <= 16384)`,
    ),
    check('feedback_row_version', sql`${t.rowVersion} >= 1`),
    check('feedback_client_build', sql`length(${t.clientBuildId}) BETWEEN 1 AND 64`),
    check('feedback_server_build', sql`length(${t.serverBuildId}) BETWEEN 1 AND 64`),
  ],
);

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
