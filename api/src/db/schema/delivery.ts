import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { asset } from './asset';
import { contract, contractItem } from './contract';
import { inventoryBatch, inventoryItem } from './inventory';
import { purchaseOrder } from './procurement';

export const deliveryOrder = sqliteTable(
  'delivery_order',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deliveryNo: text('delivery_no').notNull(),
    contractId: integer('contract_id')
      .notNull()
      .references(() => contract.id, { onDelete: 'restrict' }),
    status: text('status').notNull().default('draft'),
    shippedDate: text('shipped_date'),
    carrierName: text('carrier_name'),
    trackingNo: text('tracking_no'),
    recipientName: text('recipient_name'),
    recipientPhone: text('recipient_phone'),
    shippingAddress: text('shipping_address'),
    isDirectShip: integer('is_direct_ship').notNull().default(0),
    directPurchaseOrderId: integer('direct_purchase_order_id').references(() => purchaseOrder.id, {
      onDelete: 'restrict',
    }),
    remark: text('remark'),
    legacyShipmentId: integer('legacy_shipment_id'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at'),
    archivedByAccountId: integer('archived_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
  },
  (table) => [
    uniqueIndex('uq_delivery_order_no').on(table.deliveryNo),
    uniqueIndex('uq_delivery_legacy_shipment')
      .on(table.legacyShipmentId)
      .where(sql`${table.legacyShipmentId} IS NOT NULL`),
    index('idx_delivery_order_contract').on(table.contractId),
    index('idx_delivery_order_status').on(table.status).where(sql`${table.archivedAt} IS NULL`),
    index('idx_delivery_shipped_date')
      .on(table.shippedDate)
      .where(sql`${table.status} IN ('shipped', 'delivered')`),
    check(
      'delivery_order_status',
      sql`${table.status} IN ('draft', 'ready', 'shipped', 'delivered', 'cancelled', 'reversed')`,
    ),
    check('delivery_order_direct_ship', sql`${table.isDirectShip} IN (0,1)`),
    check('delivery_order_row_version', sql`${table.rowVersion} >= 1`),
  ],
);

export const deliveryItem = sqliteTable(
  'delivery_item',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deliveryOrderId: integer('delivery_order_id')
      .notNull()
      .references(() => deliveryOrder.id, { onDelete: 'restrict' }),
    contractItemId: integer('contract_item_id')
      .notNull()
      .references(() => contractItem.id, { onDelete: 'restrict' }),
    inventoryItemId: integer('inventory_item_id').references(() => inventoryItem.id, {
      onDelete: 'restrict',
    }),
    inventoryBatchId: integer('inventory_batch_id').references(() => inventoryBatch.id, {
      onDelete: 'restrict',
    }),
    targetAssetId: integer('target_asset_id').references(() => asset.id, {
      onDelete: 'restrict',
    }),
    quantity: integer('quantity').notNull(),
    costCents: integer('cost_cents').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_delivery_item_order').on(table.deliveryOrderId),
    index('idx_delivery_item_contract_item').on(table.contractItemId),
    index('idx_delivery_item_inv_item').on(table.inventoryItemId),
    check('delivery_item_qty_pos', sql`${table.quantity} > 0`),
  ],
);

export const deliveryReceipt = sqliteTable(
  'delivery_receipt',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deliveryOrderId: integer('delivery_order_id')
      .notNull()
      .references(() => deliveryOrder.id, { onDelete: 'restrict' }),
    receiptDate: text('receipt_date').notNull(),
    recipientSignName: text('recipient_sign_name'),
    notes: text('notes'),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_delivery_receipt_order').on(table.deliveryOrderId)],
);

export const deliveryReceiptItem = sqliteTable(
  'delivery_receipt_item',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deliveryReceiptId: integer('delivery_receipt_id')
      .notNull()
      .references(() => deliveryReceipt.id, { onDelete: 'restrict' }),
    deliveryItemId: integer('delivery_item_id')
      .notNull()
      .references(() => deliveryItem.id, { onDelete: 'restrict' }),
    receivedQuantity: integer('received_quantity').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_deliv_rcpt_item_receipt').on(table.deliveryReceiptId),
    check('delivery_receipt_item_qty_pos', sql`${table.receivedQuantity} > 0`),
  ],
);

export const deliveryReversal = sqliteTable(
  'delivery_reversal',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deliveryOrderId: integer('delivery_order_id')
      .notNull()
      .references(() => deliveryOrder.id, { onDelete: 'restrict' }),
    reason: text('reason').notNull(),
    reversedByAccountId: integer('reversed_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('uq_delivery_reversal_order').on(table.deliveryOrderId)],
);
