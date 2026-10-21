import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { product } from './product';

export const productMaintenanceConfig = sqliteTable(
  'product_maintenance_config',
  {
    productId: integer('product_id')
      .primaryKey()
      .references(() => product.id, { onDelete: 'restrict' }),
    itemsJson: text('items_json').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check(
      'product_maintenance_items',
      sql`json_valid(${table.itemsJson}) AND json_type(${table.itemsJson})='array' AND json_array_length(${table.itemsJson})<=20`,
    ),
    check('product_maintenance_version', sql`${table.rowVersion}>=1`),
  ],
);
