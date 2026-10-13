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
    specification: text('specification').notNull().default(''),
    specificationNormalized: text('specification_normalized').notNull().default(''),
    name: text('name').notNull(),
    category: text('category').notNull(),
    description: text('description'),
    inventoryMode: text('inventory_mode'),
    unit: text('unit'),
    createsCustomerAsset: integer('creates_customer_asset').notNull().default(1),
    isActive: integer('is_active').notNull().default(1),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_product_brand_model_specification').on(table.brandNormalized, table.modelNormalized, table.specificationNormalized),
    index('idx_product_active_category').on(table.isActive, table.category, table.brand, table.model),
    check(
      'product_inventory_mode',
      sql`${table.inventoryMode} IS NULL OR ${table.inventoryMode} IN ('serial', 'batch', 'none')`,
    ),
    check('product_creates_customer_asset', sql`${table.createsCustomerAsset} IN (0, 1)`),
    check('product_is_active', sql`${table.isActive} IN (0, 1)`),
    check('product_row_version', sql`${table.rowVersion} >= 1`),
  ],
);
