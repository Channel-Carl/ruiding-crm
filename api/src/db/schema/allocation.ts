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
import { contractItem } from './contract';
import { inventoryBatch, inventoryItem } from './inventory';
import { purchaseOrderItem } from './procurement';

export const contractItemFulfillmentBaseline = sqliteTable(
  'contract_item_fulfillment_baseline',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    contractItemId: integer('contract_item_id')
      .notNull()
      .references(() => contractItem.id, { onDelete: 'restrict' }),
    historicalFulfilledQuantity: integer('historical_fulfilled_quantity').notNull(),
    verifiedByAccountId: integer('verified_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    evidenceNotes: text('evidence_notes').notNull(),
    verifiedAt: text('verified_at').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_fulfillment_baseline_item').on(table.contractItemId),
    check('fulfillment_baseline_qty_nonneg', sql`${table.historicalFulfilledQuantity} >= 0`),
  ],
);

export const supplyAllocation = sqliteTable(
  'supply_allocation',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    contractItemId: integer('contract_item_id')
      .notNull()
      .references(() => contractItem.id, { onDelete: 'restrict' }),
    allocationSourceType: text('allocation_source_type').notNull(),
    inventoryItemId: integer('inventory_item_id').references(() => inventoryItem.id, {
      onDelete: 'restrict',
    }),
    inventoryBatchId: integer('inventory_batch_id').references(() => inventoryBatch.id, {
      onDelete: 'restrict',
    }),
    purchaseOrderItemId: integer('purchase_order_item_id').references(
      () => purchaseOrderItem.id,
      { onDelete: 'restrict' },
    ),
    allocatedQuantity: integer('allocated_quantity').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_supply_alloc_contract_item').on(table.contractItemId, table.status),
    index('idx_supply_alloc_item')
      .on(table.inventoryItemId)
      .where(sql`${table.status} = 'active'`),
    index('idx_supply_alloc_po_item')
      .on(table.purchaseOrderItemId)
      .where(sql`${table.status} = 'active'`),
    check(
      'supply_alloc_source_type',
      sql`${table.allocationSourceType} IN ('on_hand_item','on_hand_batch','purchase_item')`,
    ),
    check('supply_alloc_quantity_pos', sql`${table.allocatedQuantity} > 0`),
    check('supply_alloc_status', sql`${table.status} IN ('active','released','consumed')`),
  ],
);

export const supplyAllocationEvent = sqliteTable(
  'supply_allocation_event',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    supplyAllocationId: integer('supply_allocation_id')
      .notNull()
      .references(() => supplyAllocation.id, { onDelete: 'restrict' }),
    eventType: text('event_type').notNull(),
    quantity: integer('quantity').notNull(),
    reason: text('reason'),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_alloc_event_allocation').on(table.supplyAllocationId),
    check(
      'alloc_event_type',
      sql`${table.eventType} IN ('locked','released','converted_to_on_hand','reassigned','consumed')`,
    ),
    check('alloc_event_qty_pos', sql`${table.quantity} > 0`),
  ],
);
