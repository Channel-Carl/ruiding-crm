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
import { contract } from './contract';
import { product } from './product';
import { supplier } from './supplier';

export const purchaseOrder = sqliteTable(
  'purchase_order',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderNo: text('order_no').notNull(),
    supplierId: integer('supplier_id')
      .notNull()
      .references(() => supplier.id, { onDelete: 'restrict' }),
    currency: text('currency').notNull().default('CNY'),
    fxRate: integer('fx_rate').notNull().default(100_000_000),
    status: text('status').notNull().default('draft'),
    totalAmountCents: integer('total_amount_cents').notNull().default(0),
    ownerAccountId: integer('owner_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    orderDate: text('order_date'),
    expectedDeliveryDate: text('expected_delivery_date'),
    isDirectShip: integer('is_direct_ship').notNull().default(0),
    directContractId: integer('direct_contract_id').references(() => contract.id, {
      onDelete: 'restrict',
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
    uniqueIndex('uq_purchase_order_no').on(table.orderNo),
    index('idx_purchase_order_supplier').on(table.supplierId),
    index('idx_purchase_order_status').on(table.status).where(sql`${table.archivedAt} IS NULL`),
    check(
      'purchase_order_currency',
      sql`${table.currency} IN ('CNY','USD','EUR','JPY','GBP','CHF','HKD','AUD','CAD','SGD')`,
    ),
    check('purchase_order_fx_rate_pos', sql`${table.fxRate} > 0`),
    check('purchase_order_status', sql`${table.status} IN ('draft','ordered','closed','cancelled')`),
    check('purchase_order_total_nonneg', sql`${table.totalAmountCents} >= 0`),
    check('purchase_order_direct_ship', sql`${table.isDirectShip} IN (0,1)`),
    check('purchase_order_row_version', sql`${table.rowVersion} >= 1`),
  ],
);

export const purchaseOrderItem = sqliteTable(
  'purchase_order_item',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    purchaseOrderId: integer('purchase_order_id')
      .notNull()
      .references(() => purchaseOrder.id, { onDelete: 'restrict' }),
    productId: integer('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'restrict' }),
    orderedQuantity: integer('ordered_quantity').notNull(),
    cancelledQuantity: integer('cancelled_quantity').notNull().default(0),
    unitPriceCents: integer('unit_price_cents').notNull(),
    totalPriceCents: integer('total_price_cents').notNull(),
    currency: text('currency').notNull().default('CNY'),
    fxRate: integer('fx_rate').notNull().default(100_000_000),
    expectedDate: text('expected_date'),
    remark: text('remark'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_po_item_order').on(table.purchaseOrderId),
    index('idx_po_item_product').on(table.productId),
    check('po_item_ordered_qty_pos', sql`${table.orderedQuantity} > 0`),
    check('po_item_cancelled_qty_nonneg', sql`${table.cancelledQuantity} >= 0`),
    check('po_item_unit_price_nonneg', sql`${table.unitPriceCents} >= 0`),
    check('po_item_total_price_nonneg', sql`${table.totalPriceCents} >= 0`),
  ],
);

export const purchaseLogisticsBatch = sqliteTable(
  'purchase_logistics_batch',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    purchaseOrderId: integer('purchase_order_id')
      .notNull()
      .references(() => purchaseOrder.id, { onDelete: 'restrict' }),
    batchNo: text('batch_no').notNull(),
    carrierName: text('carrier_name'),
    trackingNo: text('tracking_no'),
    isCrossBorder: integer('is_cross_border').notNull().default(0),
    shippedDate: text('shipped_date'),
    estimatedArrivalDate: text('estimated_arrival_date'),
    actualArrivalDate: text('actual_arrival_date'),
    status: text('status').notNull().default('pending'),
    remark: text('remark'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_po_logistics_order').on(table.purchaseOrderId),
    check('po_logistics_cross_border', sql`${table.isCrossBorder} IN (0,1)`),
    check(
      'po_logistics_status',
      sql`${table.status} IN ('pending','in_transit','customs','arrived','cancelled')`,
    ),
  ],
);

export const goodsReceipt = sqliteTable(
  'goods_receipt',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    receiptNo: text('receipt_no').notNull(),
    purchaseOrderId: integer('purchase_order_id')
      .notNull()
      .references(() => purchaseOrder.id, { onDelete: 'restrict' }),
    logisticsBatchId: integer('logistics_batch_id').references(
      () => purchaseLogisticsBatch.id,
      { onDelete: 'restrict' },
    ),
    receiptDate: text('receipt_date').notNull(),
    status: text('status').notNull().default('draft'),
    receivedByAccountId: integer('received_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    remark: text('remark'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_goods_receipt_no').on(table.receiptNo),
    index('idx_goods_receipt_po').on(table.purchaseOrderId),
    check('goods_receipt_status', sql`${table.status} IN ('draft','confirmed','reversed')`),
    check('goods_receipt_row_version', sql`${table.rowVersion} >= 1`),
  ],
);

export const goodsReceiptItem = sqliteTable(
  'goods_receipt_item',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    goodsReceiptId: integer('goods_receipt_id')
      .notNull()
      .references(() => goodsReceipt.id, { onDelete: 'restrict' }),
    purchaseOrderItemId: integer('purchase_order_item_id')
      .notNull()
      .references(() => purchaseOrderItem.id, { onDelete: 'restrict' }),
    quantity: integer('quantity').notNull(),
    qualityStatus: text('quality_status').notNull().default('qualified'),
    inventoryMode: text('inventory_mode').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_gr_item_receipt').on(table.goodsReceiptId),
    index('idx_gr_item_po_item').on(table.purchaseOrderItemId),
    check('gr_item_qty_pos', sql`${table.quantity} > 0`),
    check(
      'gr_item_quality_status',
      sql`${table.qualityStatus} IN ('pending_inspection','qualified','unqualified')`,
    ),
    check('gr_item_inventory_mode', sql`${table.inventoryMode} IN ('serial','batch')`),
  ],
);

export const purchaseItemChange = sqliteTable(
  'purchase_item_change',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    purchaseOrderItemId: integer('purchase_order_item_id')
      .notNull()
      .references(() => purchaseOrderItem.id, { onDelete: 'restrict' }),
    changeType: text('change_type').notNull(),
    previousQuantity: integer('previous_quantity').notNull(),
    newQuantity: integer('new_quantity').notNull(),
    previousPriceCents: integer('previous_price_cents').notNull(),
    newPriceCents: integer('new_price_cents').notNull(),
    reason: text('reason').notNull(),
    changedByAccountId: integer('changed_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_po_item_change_item').on(table.purchaseOrderItemId),
    check('po_item_change_type', sql`${table.changeType} IN ('quantity_cancel','price_change')`),
  ],
);
