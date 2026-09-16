import { z } from 'zod';
import { currencyCodeSchema } from '../lib/currency';

export const supplierBrandItemSchema = z.object({
  brand: z.string(),
  isDefault: z.boolean().default(false),
  remark: z.string().nullable().optional(),
  productCount: z.number().int().nonnegative().optional(),
});

export type SupplierBrandItem = z.infer<typeof supplierBrandItemSchema>;

export const supplierPublicSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  normalizedName: z.string(),
  countryRegion: z.string(),
  contactName: z.string().nullable(),
  contactPhone: z.string().nullable(),
  contactEmail: z.string().nullable(),
  defaultCurrency: currencyCodeSchema,
  organizationUnitId: z.number().int().positive().nullable(),
  organizationUnitName: z.string().nullable().optional(),
  isActive: z.boolean(),
  remark: z.string().nullable(),
  brands: z.array(supplierBrandItemSchema).default([]),
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  archivedByAccountId: z.number().int().positive().nullable(),
});

export type SupplierPublic = z.infer<typeof supplierPublicSchema>;

export const createSupplierRequestSchema = z.object({
  name: z.string().trim().min(1, '供应商名称不能为空').max(100, '供应商名称不能超过 100 字符'),
  countryRegion: z.string().trim().max(10).default('CN'),
  contactName: z.string().trim().max(50).nullable().optional(),
  contactPhone: z.string().trim().max(50).nullable().optional(),
  contactEmail: z.string().trim().max(100).nullable().optional(),
  defaultCurrency: currencyCodeSchema.default('CNY'),
  organizationUnitId: z.number().int().positive().nullable().optional(),
  remark: z.string().trim().max(500).nullable().optional(),
});

export type CreateSupplierRequest = z.infer<typeof createSupplierRequestSchema>;

export const patchSupplierRequestSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  countryRegion: z.string().trim().max(10).optional(),
  contactName: z.string().trim().max(50).nullable().optional(),
  contactPhone: z.string().trim().max(50).nullable().optional(),
  contactEmail: z.string().trim().max(100).nullable().optional(),
  defaultCurrency: currencyCodeSchema.optional(),
  organizationUnitId: z.number().int().positive().nullable().optional(),
  remark: z.string().trim().max(500).nullable().optional(),
  rowVersion: z.number().int().positive(),
});

export type PatchSupplierRequest = z.infer<typeof patchSupplierRequestSchema>;

export const supplierListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
  q: z.string().trim().optional(),
  isActive: z
    .union([z.boolean(), z.string().transform((val) => val === 'true' || val === '1')])
    .optional(),
  defaultCurrency: currencyCodeSchema.optional(),
  includeArchived: z
    .preprocess((val) => val === 'true' || val === true || val === '1', z.boolean())
    .optional(),
});

export type SupplierListQuery = z.infer<typeof supplierListQuerySchema>;

export const archiveSupplierRequestSchema = z.object({
  rowVersion: z.number().int().positive(),
  reason: z.string().trim().max(500).optional(),
});

export type ArchiveSupplierRequest = z.infer<typeof archiveSupplierRequestSchema>;

export const supplierListResponseSchema = z.object({
  items: z.array(supplierPublicSchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
});

export type SupplierListResponse = z.infer<typeof supplierListResponseSchema>;

export const productSupplierPublicSchema = z.object({
  id: z.number().int().positive(),
  productId: z.number().int().positive(),
  supplierId: z.number().int().positive(),
  supplierName: z.string().optional(),
  isDefault: z.boolean(),
  supplierProductCode: z.string().nullable(),
  remark: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ProductSupplierPublic = z.infer<typeof productSupplierPublicSchema>;

export const setProductSuppliersRequestSchema = z.object({
  suppliers: z.array(
    z.object({
      supplierId: z.number().int().positive(),
      isDefault: z.boolean().default(false),
      supplierProductCode: z.string().trim().max(100).nullable().optional(),
      remark: z.string().trim().max(500).nullable().optional(),
    }),
  ),
});

export type SetProductSuppliersRequest = z.infer<typeof setProductSuppliersRequestSchema>;
