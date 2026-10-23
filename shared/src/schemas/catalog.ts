import { z } from 'zod';
import { productMaintenanceConfigSchema } from './asset-maintenance';

export const INVENTORY_MODES = ['serial', 'batch', 'none'] as const;
export type InventoryMode = (typeof INVENTORY_MODES)[number];

export const productSupplierItemSchema = z.object({
  id: z.number().int().positive(),
  supplierId: z.number().int().positive(),
  supplierName: z.string(),
  isDefault: z.boolean(),
  supplierProductCode: z.string().nullable().optional(),
  remark: z.string().nullable().optional(),
});

export type ProductSupplierItem = z.infer<typeof productSupplierItemSchema>;

export const productSalesMetricsSchema = z.object({
  contractCount: z.number().int().nonnegative(),
  totalSoldQuantity: z.number().int().nonnegative(),
  totalSalesCents: z.number().int().nonnegative().nullable().optional(),
  avgPriceCents: z.number().int().nonnegative().nullable().optional(),
  minPriceCents: z.number().int().nonnegative().nullable().optional(),
  maxPriceCents: z.number().int().nonnegative().nullable().optional(),
  lastSoldDate: z.string().nullable().optional(),
});

export type ProductSalesMetrics = z.infer<typeof productSalesMetricsSchema>;

export const productPublicSchema = z.object({
  id: z.number().int().positive(),
  brand: z.string(),
  model: z.string(),
  specification: z.string().optional(),
  name: z.string(),
  category: z.string(),
  description: z.string().nullable(),
  inventoryMode: z.enum(INVENTORY_MODES).nullable().optional(),
  unit: z.string().nullable().optional(),
  createsCustomerAsset: z.boolean().default(true),
  supplierId: z.number().int().positive().nullable().optional(),
  supplierName: z.string().nullable().optional(),
  suppliers: z.array(productSupplierItemSchema).default([]),
  salesMetrics: productSalesMetricsSchema.nullable().optional(),
  isActive: z.boolean(),
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ProductPublic = z.infer<typeof productPublicSchema>;
export const productReviewCandidatesSchema = z.array(productPublicSchema);

export const productSupplierInputSchema = z.object({
  supplierId: z.number().int().positive(),
  isDefault: z.boolean().default(false),
  remark: z.string().max(200).nullable().optional(),
});

const productUnitSchema = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .refine((value) => !/^\d+(?:\.\d+)?$/.test(value), {
    message: '计量单位不能是纯数字，请填写“个、件、台”等单位名称',
  });

export const createProductRequestSchema = z.object({
  maintenanceItems: productMaintenanceConfigSchema.shape.items.optional(),
  brand: z.string().max(100).optional(),
  model: z.string().max(100).optional(),
  specification: z.string().trim().max(500).optional(),
  reviewFingerprint: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  reviewReason: z.string().trim().min(1).max(1000).optional(),
  name: z.string().max(200).optional(),
  category: z.string().max(100).optional(),
  description: z.string().max(2000).nullable().optional(),
  inventoryMode: z.enum(INVENTORY_MODES).nullable().optional(),
  unit: productUnitSchema.nullable().optional(),
  createsCustomerAsset: z.boolean().optional(),
  supplierId: z.number().int().positive().nullable().optional(),
  suppliers: z.array(productSupplierInputSchema).optional(),
});

export const patchProductRequestSchema = z.object({
  brand: z.string().min(1).max(100).optional(),
  model: z.string().min(1).max(100).optional(),
  specification: z.string().trim().max(500).optional(),
  reviewFingerprint: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  reviewReason: z.string().trim().min(1).max(1000).optional(),
  name: z.string().min(1).max(200).optional(),
  category: z.string().min(1).max(100).optional(),
  description: z.string().max(2000).nullable().optional(),
  inventoryMode: z.enum(INVENTORY_MODES).nullable().optional(),
  unit: productUnitSchema.nullable().optional(),
  createsCustomerAsset: z.boolean().optional(),
  supplierId: z.number().int().positive().nullable().optional(),
  suppliers: z.array(productSupplierInputSchema).optional(),
  rowVersion: z.number().int().positive(),
});

export const rowVersionRequestSchema = z.object({
  rowVersion: z.number().int().positive(),
});

export const productListResponseSchema = z.object({
  items: z.array(productPublicSchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
});

export type ProductListResponse = z.infer<typeof productListResponseSchema>;

export const researchTopicPublicSchema = z.object({
  id: z.number().int().positive(),
  parentId: z.number().int().positive().nullable(),
  name: z.string(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  path: z.array(z.string()),
});

export type ResearchTopicPublic = z.infer<typeof researchTopicPublicSchema> & {
  children: ResearchTopicPublic[];
};

export const createResearchTopicRequestSchema = z.object({
  name: z.string().max(100).optional(),
  parentId: z.number().int().positive().nullable().optional(),
  sortOrder: z.number().int().optional(),
});

export const patchResearchTopicRequestSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  sortOrder: z.number().int().optional(),
  rowVersion: z.number().int().positive(),
});

export const moveResearchTopicRequestSchema = z.object({
  parentId: z.number().int().positive().nullable(),
  rowVersion: z.number().int().positive(),
});
