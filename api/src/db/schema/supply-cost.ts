import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { deliveryOrder } from './delivery';
import { inventoryBatch, inventoryItem } from './inventory';
import { goodsReceipt, purchaseOrder } from './procurement';

export const costComponent = sqliteTable(
  'cost_component',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    componentType: text('component_type').notNull(),
    purchaseOrderId: integer('purchase_order_id').references(() => purchaseOrder.id, {
      onDelete: 'restrict',
    }),
    goodsReceiptId: integer('goods_receipt_id').references(() => goodsReceipt.id, {
      onDelete: 'restrict',
    }),
    deliveryOrderId: integer('delivery_order_id').references(() => deliveryOrder.id, {
      onDelete: 'restrict',
    }),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('CNY'),
    fxRate: integer('fx_rate').notNull().default(100000000),
    cnyAmountCents: integer('cny_amount_cents').notNull(),
    isEstimated: integer('is_estimated').notNull().default(0),
    evidenceNotes: text('evidence_notes'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_cost_component_po').on(table.purchaseOrderId),
    index('idx_cost_component_gr').on(table.goodsReceiptId),
    index('idx_cost_component_do').on(table.deliveryOrderId),
    check(
      'cost_comp_type',
      sql`${table.componentType} IN ('purchase_price', 'freight_insurance', 'customs_duty', 'customs_clearance', 'domestic_logistics', 'other_direct')`,
    ),
    check('cost_comp_amount', sql`${table.amountCents} >= 0`),
    check('cost_comp_fx', sql`${table.fxRate} > 0`),
    check('cost_comp_cny', sql`${table.cnyAmountCents} >= 0`),
    check('cost_comp_est', sql`${table.isEstimated} IN (0, 1)`),
    check('cost_comp_row_version', sql`${table.rowVersion} >= 1`),
  ],
);

export const costAllocationVersion = sqliteTable(
  'cost_allocation_version',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    costComponentId: integer('cost_component_id')
      .notNull()
      .references(() => costComponent.id, { onDelete: 'restrict' }),
    versionNumber: integer('version_number').notNull().default(1),
    allocationMethod: text('allocation_method').notNull().default('purchase_amount_ratio'),
    status: text('status').notNull().default('draft'),
    totalAllocatedCnyCents: integer('total_allocated_cny_cents').notNull(),
    confirmedByAccountId: integer('confirmed_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
    confirmedAt: text('confirmed_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_cost_alloc_version').on(table.costComponentId, table.versionNumber),
    check('cost_alloc_version_no', sql`${table.versionNumber} >= 1`),
    check('cost_alloc_method', sql`${table.allocationMethod} IN ('purchase_amount_ratio', 'manual')`),
    check('cost_alloc_status', sql`${table.status} IN ('draft', 'confirmed', 'superseded')`),
    check('cost_alloc_total', sql`${table.totalAllocatedCnyCents} >= 0`),
  ],
);

export const costAllocationEntry = sqliteTable(
  'cost_allocation_entry',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    costAllocationVersionId: integer('cost_allocation_version_id')
      .notNull()
      .references(() => costAllocationVersion.id, { onDelete: 'restrict' }),
    targetType: text('target_type').notNull(),
    inventoryItemId: integer('inventory_item_id').references(() => inventoryItem.id, {
      onDelete: 'restrict',
    }),
    inventoryBatchId: integer('inventory_batch_id').references(() => inventoryBatch.id, {
      onDelete: 'restrict',
    }),
    allocatedCnyCents: integer('allocated_cny_cents').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_cost_entry_version').on(table.costAllocationVersionId),
    index('idx_cost_entry_item').on(table.inventoryItemId),
    index('idx_cost_entry_batch').on(table.inventoryBatchId),
    check('cost_entry_target_type', sql`${table.targetType} IN ('inventory_item', 'inventory_batch')`),
    check('cost_entry_allocated_cny', sql`${table.allocatedCnyCents} >= 0`),
  ],
);

export const costConfirmationEvent = sqliteTable(
  'cost_confirmation_event',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    targetType: text('target_type').notNull(),
    targetId: integer('target_id').notNull(),
    confirmationStatus: text('confirmation_status').notNull(),
    totalCostCnyCents: integer('total_cost_cny_cents').notNull(),
    notes: text('notes'),
    confirmedByAccountId: integer('confirmed_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_cost_confirm_event_target').on(table.targetType, table.targetId),
    check('cost_confirm_target_type', sql`${table.targetType} IN ('inventory_item', 'inventory_batch')`),
    check('cost_confirm_status', sql`${table.confirmationStatus} IN ('pending', 'estimated', 'confirmed')`),
    check('cost_confirm_total', sql`${table.totalCostCnyCents} >= 0`),
  ],
);
