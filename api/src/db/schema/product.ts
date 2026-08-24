import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const product = sqliteTable(
  'product',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    brand: text('brand').notNull(),
    brandNormalized: text('brand_normalized').notNull(),
    model: text('model').notNull(),
    modelNormalized: text('model_normalized').notNull(),
    name: text('name').notNull(),
    category: text('category').notNull(),
    description: text('description'),
    isActive: integer('is_active').notNull().default(1),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_product_brand_model').on(table.brandNormalized, table.modelNormalized),
    index('idx_product_active_category').on(table.isActive, table.category, table.brand, table.model),
    check('product_is_active', sql`${table.isActive} IN (0, 1)`),
    check('product_row_version', sql`${table.rowVersion} >= 1`),
  ],
);
