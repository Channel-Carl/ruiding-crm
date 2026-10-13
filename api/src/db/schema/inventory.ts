import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { asset } from './asset';
import { product } from './product';
import { supplier } from './supplier';

export const inventoryItem = sqliteTable(
  'inventory_item',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    brand: text('brand').notNull(),
    model: text('model').notNull(),
    serialNo: text('serial_no').notNull(),
    normalizedSerialNo: text('normalized_serial_no').notNull(),
    productId: integer('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'restrict' }),
    supplierId: integer('supplier_id').references(() => supplier.id, { onDelete: 'restrict' }),
    ownership: text('ownership').notNull().default('company'),
    custodyStatus: text('custody_status').notNull().default('company'),
    intendedUse: text('intended_use').notNull().default('sale'),
    qualityStatus: text('quality_status').notNull().default('pending_inspection'),
    receiptItemId: integer('receipt_item_id'),
    inboundDate: text('inbound_date').notNull(),
    inboundCostCents: integer('inbound_cost_cents').notNull().default(0),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at'),
    archivedByAccountId: integer('archived_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
  },
  (table) => [
    uniqueIndex('uq_inventory_item_brand_serial').on(table.brand, table.normalizedSerialNo),
    index('idx_inventory_item_product').on(table.productId),
    index('idx_inventory_item_status').on(table.custodyStatus, table.qualityStatus, table.ownership),
    check('inventory_item_ownership', sql`${table.ownership} IN ('company', 'customer', 'supplier')`),
    check(
      'inventory_item_custody',
      sql`${table.custodyStatus} IN ('company', 'supplier', 'in_transit', 'customer', 'repair_facility', 'unknown')`,
    ),
    check('inventory_item_intended_use', sql`${table.intendedUse} IN ('sale', 'demo', 'internal')`),
    check(
      'inventory_item_quality',
      sql`${table.qualityStatus} IN ('pending_inspection', 'qualified', 'repair', 'unqualified', 'scrapped')`,
    ),
    check('inventory_item_row_version', sql`${table.rowVersion} >= 1`),
  ],
);

export const inventoryItemSerialHistory = sqliteTable(
  'inventory_item_serial_history',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    inventoryItemId: integer('inventory_item_id')
      .notNull()
      .references(() => inventoryItem.id, { onDelete: 'restrict' }),
    previousSerialNo: text('previous_serial_no').notNull(),
    newSerialNo: text('new_serial_no').notNull(),
    reason: text('reason').notNull(),
    changedByAccountId: integer('changed_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_item_serial_hist_item').on(table.inventoryItemId)],
);

export const inventoryBatch = sqliteTable(
  'inventory_batch',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    batchNo: text('batch_no').notNull(),
    productId: integer('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'restrict' }),
    supplierId: integer('supplier_id').references(() => supplier.id, { onDelete: 'restrict' }),
    receiptItemId: integer('receipt_item_id'),
    onHandQuantity: integer('on_hand_quantity').notNull().default(0),
    allocatedQuantity: integer('allocated_quantity').notNull().default(0),
    inboundDate: text('inbound_date').notNull(),
    ownership: text('ownership').notNull().default('company'),
    custodyStatus: text('custody_status').notNull().default('company'),
    intendedUse: text('intended_use').notNull().default('sale'),
    qualityStatus: text('quality_status').notNull().default('qualified'),
    inboundCostCents: integer('inbound_cost_cents').notNull().default(0),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_inventory_batch_no').on(table.batchNo),
    index('idx_inventory_batch_product').on(table.productId),
    index('idx_inventory_batch_fifo').on(table.productId, table.inboundDate, table.id),
    check('inventory_batch_on_hand', sql`${table.onHandQuantity} >= 0`),
    check('inventory_batch_allocated', sql`${table.allocatedQuantity} >= 0`),
    check('inventory_batch_ownership', sql`${table.ownership} IN ('company', 'customer', 'supplier')`),
    check(
      'inventory_batch_custody',
      sql`${table.custodyStatus} IN ('company', 'supplier', 'in_transit', 'customer', 'repair_facility', 'unknown')`,
    ),
    check('inventory_batch_intended_use', sql`${table.intendedUse} IN ('sale', 'demo', 'internal')`),
    check(
      'inventory_batch_quality',
      sql`${table.qualityStatus} IN ('pending_inspection', 'qualified', 'repair', 'unqualified', 'scrapped')`,
    ),
    check('inventory_batch_row_version', sql`${table.rowVersion} >= 1`),
    check('inventory_batch_inbound_date', sql`length(${table.inboundDate}) = 10 AND date(${table.inboundDate}, '+0 days') IS NOT NULL AND date(${table.inboundDate}, '+0 days') = ${table.inboundDate}`),
  ],
);

export const assetInventoryItemLink = sqliteTable(
  'asset_inventory_item_link',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    assetId: integer('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'restrict' }),
    inventoryItemId: integer('inventory_item_id')
      .notNull()
      .references(() => inventoryItem.id, { onDelete: 'restrict' }),
    isActive: integer('is_active').notNull().default(1),
    linkedAt: text('linked_at').notNull(),
    unlinkedAt: text('unlinked_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_asset_item_link_asset').on(table.assetId, table.isActive),
    index('idx_asset_item_link_item').on(table.inventoryItemId, table.isActive),
    check('asset_item_link_is_active', sql`${table.isActive} IN (0, 1)`),
  ],
);

export const inventoryMovement = sqliteTable(
  'inventory_movement',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    movementType: text('movement_type').notNull(),
    inventoryItemId: integer('inventory_item_id').references(() => inventoryItem.id, {
      onDelete: 'restrict',
    }),
    inventoryBatchId: integer('inventory_batch_id').references(() => inventoryBatch.id, {
      onDelete: 'restrict',
    }),
    quantity: integer('quantity').notNull(),
    fromCustodyStatus: text('from_custody_status').notNull(),
    toCustodyStatus: text('to_custody_status').notNull(),
    referenceType: text('reference_type').notNull(),
    referenceId: integer('reference_id').notNull(),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_inv_movement_item').on(table.inventoryItemId),
    index('idx_inv_movement_batch').on(table.inventoryBatchId),
    index('idx_inv_movement_ref').on(table.referenceType, table.referenceId),
    check(
      'inv_movement_type',
      sql`${table.movementType} IN ('receipt', 'issue', 'sales_return', 'purchase_return', 'adjustment', 'reversal')`,
    ),
    check('inv_movement_qty', sql`${table.quantity} > 0`),
    check(
      'inv_movement_ref_type',
      sql`${table.referenceType} IN ('goods_receipt', 'delivery_order', 'sales_return', 'purchase_return', 'inventory_adjustment', 'initial_import')`,
    ),
  ],
);
