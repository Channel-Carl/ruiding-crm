import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { contract } from './contract';
import { deliveryItem, deliveryOrder } from './delivery';
import { inventoryBatch, inventoryItem } from './inventory';
import { goodsReceipt, goodsReceiptItem } from './procurement';
import { supplier } from './supplier';
import { product } from './product';

export const salesReturn = sqliteTable(
  'sales_return',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    returnNo: text('return_no').notNull(),
    contractId: integer('contract_id')
      .notNull()
      .references(() => contract.id, { onDelete: 'restrict' }),
    deliveryOrderId: integer('delivery_order_id')
      .notNull()
      .references(() => deliveryOrder.id, { onDelete: 'restrict' }),
    status: text('status').notNull().default('draft'),
    returnDate: text('return_date').notNull(),
    reason: text('reason').notNull(),
    actionAfterInspection: text('action_after_inspection').notNull().default('refulfill'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_sales_return_no').on(table.returnNo),
    index('idx_sales_return_contract').on(table.contractId),
    check('sales_return_status', sql`${table.status} IN ('draft', 'received', 'inspected', 'completed', 'cancelled')`),
    check(
      'sales_return_action',
      sql`${table.actionAfterInspection} IN ('refulfill', 'cancel_order', 'unsettled')`,
    ),
    check('sales_return_row_version', sql`${table.rowVersion} >= 1`),
  ],
);

export const salesReturnItem = sqliteTable(
  'sales_return_item',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    salesReturnId: integer('sales_return_id')
      .notNull()
      .references(() => salesReturn.id, { onDelete: 'restrict' }),
    deliveryItemId: integer('delivery_item_id')
      .notNull()
      .references(() => deliveryItem.id, { onDelete: 'restrict' }),
    inventoryItemId: integer('inventory_item_id').references(() => inventoryItem.id, {
      onDelete: 'restrict',
    }),
    quantity: integer('quantity').notNull(),
    qualityStatus: text('quality_status').notNull().default('pending_inspection'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_sales_return_item_return').on(table.salesReturnId),
    check('sales_return_item_quantity', sql`${table.quantity} > 0`),
  ],
);

export const purchaseReturn = sqliteTable(
  'purchase_return',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    returnNo: text('return_no').notNull(),
    supplierId: integer('supplier_id')
      .notNull()
      .references(() => supplier.id, { onDelete: 'restrict' }),
    goodsReceiptId: integer('goods_receipt_id')
      .notNull()
      .references(() => goodsReceipt.id, { onDelete: 'restrict' }),
    status: text('status').notNull().default('draft'),
    returnDate: text('return_date').notNull(),
    reason: text('reason').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_purchase_return_no').on(table.returnNo),
    index('idx_purchase_return_supplier').on(table.supplierId),
    check('purchase_return_status', sql`${table.status} IN ('draft', 'shipped', 'completed', 'cancelled')`),
    check('purchase_return_row_version', sql`${table.rowVersion} >= 1`),
  ],
);

export const purchaseReturnItem = sqliteTable(
  'purchase_return_item',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    purchaseReturnId: integer('purchase_return_id')
      .notNull()
      .references(() => purchaseReturn.id, { onDelete: 'restrict' }),
    goodsReceiptItemId: integer('goods_receipt_item_id')
      .notNull()
      .references(() => goodsReceiptItem.id, { onDelete: 'restrict' }),
    inventoryItemId: integer('inventory_item_id').references(() => inventoryItem.id, {
      onDelete: 'restrict',
    }),
    inventoryBatchId: integer('inventory_batch_id').references(() => inventoryBatch.id, {
      onDelete: 'restrict',
    }),
    quantity: integer('quantity').notNull(),
    refundAmountCents: integer('refund_amount_cents').notNull().default(0),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_purch_return_item_return').on(table.purchaseReturnId),
    check('purch_return_item_qty', sql`${table.quantity} > 0`),
    check('purch_return_item_refund', sql`${table.refundAmountCents} >= 0`),
  ],
);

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
