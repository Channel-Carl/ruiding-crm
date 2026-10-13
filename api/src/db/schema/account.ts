import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const account = sqliteTable(
  'account',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    username: text('username').notNull(),
    usernameNormalized: text('username_normalized').notNull(),
    passwordAlgorithm: text('password_algorithm').notNull(),
    passwordIterations: integer('password_iterations').notNull(),
    passwordSalt: text('password_salt').notNull(),
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name').notNull(),
    isAdmin: integer('is_admin').notNull().default(0),
    isActive: integer('is_active').notNull().default(1),
    mustChangePassword: integer('must_change_password').notNull().default(0),
    passwordChangedAt: text('password_changed_at').notNull(),
    lastLoginAt: text('last_login_at'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_account_username_normalized').on(table.usernameNormalized),
    index('idx_account_active').on(table.isActive, table.id),
    check('account_password_algorithm', sql`${table.passwordAlgorithm} = 'pbkdf2-sha256'`),
    check('account_password_iterations', sql`${table.passwordIterations} > 0`),
    check('account_is_admin', sql`${table.isAdmin} IN (0, 1)`),
    check('account_is_active', sql`${table.isActive} IN (0, 1)`),
    check('account_must_change_password', sql`${table.mustChangePassword} IN (0, 1)`),
    check('account_row_version', sql`${table.rowVersion} >= 1`),
  ],
);

export const accountPermission = sqliteTable(
  'account_permission',
  {
    accountId: integer('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    module: text('module').notNull(),
    canView: integer('can_view').notNull().default(0),
    canEdit: integer('can_edit').notNull().default(0),
    canArchive: integer('can_archive').notNull().default(0),
    canViewContractAmount: integer('can_view_contract_amount').notNull().default(0),
    canViewActualContractAmount: integer('can_view_actual_contract_amount').notNull().default(0),
    canViewContractBuyer: integer('can_view_contract_buyer').notNull().default(0),
    canViewPaymentStatus: integer('can_view_payment_status').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
    updatedByAccountId: integer('updated_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.module] }),
    check(
      'account_permission_module',
      sql`${table.module} IN ('customer_map','research','opportunity','work','contract','payment','monthly_profit','asset','service','dashboard','system','procurement','inventory','delivery')`,
    ),
    check('account_permission_can_view', sql`${table.canView} IN (0, 1)`),
    check('account_permission_can_edit', sql`${table.canEdit} IN (0, 1)`),
    check('account_permission_can_archive', sql`${table.canArchive} IN (0, 1)`),
    check(
      'account_permission_monthly_profit_no_archive',
      sql`${table.module} != 'monthly_profit' OR ${table.canArchive} = 0`,
    ),
    check('account_permission_contract_amount', sql`${table.canViewContractAmount} IN (0, 1)`),
    check(
      'account_permission_actual_contract_amount',
      sql`${table.canViewActualContractAmount} IN (0, 1)`,
    ),
    check('account_permission_contract_buyer', sql`${table.canViewContractBuyer} IN (0, 1)`),
    check('account_permission_payment_status', sql`${table.canViewPaymentStatus} IN (0, 1)`),
    check(
      'account_permission_view_required',
      sql`(${table.canEdit} = 0 AND ${table.canArchive} = 0) OR ${table.canView} = 1`,
    ),
    check(
      'account_permission_contract_fields_scope',
      sql`(${table.canViewContractAmount} = 0 AND ${table.canViewActualContractAmount} = 0 AND ${table.canViewContractBuyer} = 0 AND ${table.canViewPaymentStatus} = 0) OR (${table.module} = 'contract' AND ${table.canView} = 1)`,
    ),
  ],
);

export const session = sqliteTable(
  'session',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: text('expires_at').notNull(),
    absoluteExpiresAt: text('absolute_expires_at').notNull(),
    revokedAt: text('revoked_at'),
    revokeReason: text('revoke_reason'),
    createdAt: text('created_at').notNull(),
    lastSeenAt: text('last_seen_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_session_token_hash').on(table.tokenHash),
    index('idx_session_account_active').on(table.accountId, table.revokedAt, table.expiresAt),
    index('idx_session_expiry').on(table.expiresAt),
  ],
);

export const loginAttempt = sqliteTable(
  'login_attempt',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    usernameNormalized: text('username_normalized').notNull(),
    ipHash: text('ip_hash').notNull(),
    succeeded: integer('succeeded').notNull(),
    attemptedAt: text('attempted_at').notNull(),
  },
  (table) => [
    index('idx_login_attempt_user_time').on(table.usernameNormalized, table.attemptedAt),
    index('idx_login_attempt_ip_time').on(table.ipHash, table.attemptedAt),
    check('login_attempt_succeeded', sql`${table.succeeded} IN (0, 1)`),
  ],
);
