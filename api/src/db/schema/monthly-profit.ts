import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { account } from './account';

export const monthlyOperatingExpense = sqliteTable(
  'monthly_operating_expense',
  {
    expenseMonth: text('expense_month').primaryKey().notNull(),
    outboundFreightCents: integer('outbound_freight_cents'),
    laborCents: integer('labor_cents'),
    rentCents: integer('rent_cents'),
    otherCents: integer('other_cents'),
    remark: text('remark'),
    status: text('status').notNull().default('draft'),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    updatedByAccountId: integer('updated_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    check(
      'monthly_expense_month',
      sql`${table.expenseMonth} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND substr(${table.expenseMonth}, 1, 4) BETWEEN '0001' AND '9999' AND substr(${table.expenseMonth}, 6, 2) BETWEEN '01' AND '12'`,
    ),
    ...[table.outboundFreightCents, table.laborCents, table.rentCents, table.otherCents].map(
      (column) =>
        check(
          `monthly_${column.name}_safe`,
          sql`${column} IS NULL OR (typeof(${column}) = 'integer' AND ${column} BETWEEN 0 AND 9007199254740991)`,
        ),
    ),
    check('monthly_expense_status', sql`${table.status} IN ('draft', 'confirmed')`),
    check(
      'monthly_expense_confirmed',
      sql`${table.status} != 'confirmed' OR (${table.outboundFreightCents} IS NOT NULL AND ${table.laborCents} IS NOT NULL AND ${table.rentCents} IS NOT NULL AND ${table.otherCents} IS NOT NULL)`,
    ),
    check('monthly_expense_version', sql`${table.rowVersion} >= 1`),
  ],
);
