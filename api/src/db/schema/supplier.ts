import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { organizationUnit } from './organization';
import { product } from './product';

export const supplier = sqliteTable(
  'supplier',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    countryRegion: text('country_region').notNull().default('CN'),
    contactName: text('contact_name'),
    contactPhone: text('contact_phone'),
    contactEmail: text('contact_email'),
    defaultCurrency: text('default_currency').notNull().default('CNY'),
    organizationUnitId: integer('organization_unit_id').references(() => organizationUnit.id, {
      onDelete: 'restrict',
    }),
    isActive: integer('is_active').notNull().default(1),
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
    uniqueIndex('uq_supplier_normalized_name').on(table.normalizedName),
    index('idx_supplier_active').on(table.isActive),
    index('idx_supplier_org_unit').on(table.organizationUnitId),
    check(
      'supplier_default_currency',
      sql`${table.defaultCurrency} IN ('CNY','USD','EUR','JPY','GBP','CHF','HKD','AUD','CAD','SGD')`,
    ),
    check('supplier_is_active', sql`${table.isActive} IN (0, 1)`),
    check('supplier_row_version', sql`${table.rowVersion} >= 1`),
  ],
);

export const productSupplier = sqliteTable(
  'product_supplier',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productId: integer('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'restrict' }),
    supplierId: integer('supplier_id')
      .notNull()
      .references(() => supplier.id, { onDelete: 'restrict' }),
    isDefault: integer('is_default').notNull().default(0),
    supplierProductCode: text('supplier_product_code'),
    remark: text('remark'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_product_supplier').on(table.productId, table.supplierId),
    index('idx_product_supplier_supplier').on(table.supplierId),
    check('product_supplier_is_default', sql`${table.isDefault} IN (0, 1)`),
  ],
);
