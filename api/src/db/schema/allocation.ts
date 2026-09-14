import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { contractItem } from './contract';
import { inventoryBatch, inventoryItem } from './inventory';
import { purchaseOrderItem } from './procurement';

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
