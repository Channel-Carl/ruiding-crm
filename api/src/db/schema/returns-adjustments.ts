import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { inventoryBatch, inventoryItem } from './inventory';
import { product } from './product';

export const inventoryAdjustment = sqliteTable(
  'inventory_adjustment',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    adjustmentNo: text('adjustment_no').notNull(),
    adjustmentType: text('adjustment_type').notNull(),
    inventoryItemId: integer('inventory_item_id').references(() => inventoryItem.id, {
      onDelete: 'restrict',
    }),
    inventoryBatchId: integer('inventory_batch_id').references(() => inventoryBatch.id, {
      onDelete: 'restrict',
    }),
    quantityDelta: integer('quantity_delta').notNull(),
    reason: text('reason').notNull(),
    evidenceNotes: text('evidence_notes').notNull(),
    approvedByAccountId: integer('approved_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_inventory_adjustment_no').on(table.adjustmentNo),
    index('idx_inv_adj_item').on(table.inventoryItemId),
    index('idx_inv_adj_batch').on(table.inventoryBatchId),
    check(
      'inv_adj_type',
      sql`${table.adjustmentType} IN ('stock_in_opening', 'stock_in_found', 'stock_out_loss', 'stock_out_scrap', 'quantity_correction')`,
    ),
    check('inv_adj_row_version', sql`${table.rowVersion} >= 1`),
  ],
);

export const inventoryOpeningBalance = sqliteTable(
  'inventory_opening_balance',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productId: integer('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'restrict' }),
    inventoryMode: text('inventory_mode').notNull(),
    quantity: integer('quantity').notNull(),
    unitCostCents: integer('unit_cost_cents').notNull().default(0),
    currency: text('currency').notNull().default('CNY'),
    status: text('status').notNull().default('draft'),
    confirmedByAccountId: integer('confirmed_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
    inboundDate: text('inbound_date').notNull(),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_opening_bal_product').on(table.productId),
    check('opening_bal_mode', sql`${table.inventoryMode} IN ('serial', 'batch')`),
    check('opening_bal_quantity', sql`${table.quantity} > 0`),
    check('opening_bal_unit_cost', sql`${table.unitCostCents} >= 0`),
    check('opening_bal_status', sql`${table.status} IN ('draft', 'confirmed')`),
  ],
);
