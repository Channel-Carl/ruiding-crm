import { z } from 'zod';
import {
  INVENTORY_CUSTODY_STATUS,
  INVENTORY_INTENDED_USE,
  INVENTORY_MOVEMENT_TYPE,
  INVENTORY_OWNERSHIP,
  INVENTORY_QUALITY_STATUS,
  INVENTORY_REFERENCE_TYPE,
} from '../enums/inventory';

export const inventoryOwnershipSchema = z.enum(INVENTORY_OWNERSHIP);
export const inventoryCustodyStatusSchema = z.enum(INVENTORY_CUSTODY_STATUS);
export const inventoryIntendedUseSchema = z.enum(INVENTORY_INTENDED_USE);
export const inventoryQualityStatusSchema = z.enum(INVENTORY_QUALITY_STATUS);
export const inventoryMovementTypeSchema = z.enum(INVENTORY_MOVEMENT_TYPE);
export const inventoryReferenceTypeSchema = z.enum(INVENTORY_REFERENCE_TYPE);

export const inventoryItemPublicSchema = z.object({
  id: z.number().int().positive(),
  brand: z.string(),
  model: z.string(),
  serialNo: z.string(),
  normalizedSerialNo: z.string(),
  productId: z.number().int().positive(),
  productName: z.string().optional(),
  productCategory: z.string().optional(),
  supplierId: z.number().int().positive().nullable(),
  supplierName: z.string().nullable().optional(),
  ownership: inventoryOwnershipSchema,
  custodyStatus: inventoryCustodyStatusSchema,
  intendedUse: inventoryIntendedUseSchema,
  qualityStatus: inventoryQualityStatusSchema,
  receiptItemId: z.number().int().positive().nullable(),
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  archivedByAccountId: z.number().int().positive().nullable(),
  isSellable: z.boolean(),
  activeAssetId: z.number().int().positive().nullable().optional(),
  activeAssetCustomerName: z.string().nullable().optional(),
});
export type InventoryItemPublic = z.infer<typeof inventoryItemPublicSchema>;

export const inventoryItemSerialHistoryPublicSchema = z.object({
  id: z.number().int().positive(),
  inventoryItemId: z.number().int().positive(),
  previousSerialNo: z.string(),
  newSerialNo: z.string(),
  reason: z.string(),
  changedByAccountId: z.number().int().positive(),
  changedByAccountName: z.string().optional(),
  createdAt: z.string(),
});
export type InventoryItemSerialHistoryPublic = z.infer<typeof inventoryItemSerialHistoryPublicSchema>;

export const inventoryBatchPublicSchema = z.object({
  id: z.number().int().positive(),
  batchNo: z.string(),
  productId: z.number().int().positive(),
  productName: z.string().optional(),
  productCategory: z.string().optional(),
  productUnit: z.string().nullable().optional(),
  supplierId: z.number().int().positive().nullable(),
  supplierName: z.string().nullable().optional(),
  receiptItemId: z.number().int().positive().nullable(),
  onHandQuantity: z.number().int().nonnegative(),
  allocatedQuantity: z.number().int().nonnegative(),
  availableQuantity: z.number().int().nonnegative(),
  ownership: inventoryOwnershipSchema,
  custodyStatus: inventoryCustodyStatusSchema,
  intendedUse: inventoryIntendedUseSchema,
  qualityStatus: inventoryQualityStatusSchema,
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  isSellable: z.boolean(),
});
export type InventoryBatchPublic = z.infer<typeof inventoryBatchPublicSchema>;

export const inventoryMovementPublicSchema = z.object({
  id: z.number().int().positive(),
  movementType: inventoryMovementTypeSchema,
  inventoryItemId: z.number().int().positive().nullable(),
  inventoryBatchId: z.number().int().positive().nullable(),
  itemSerialNo: z.string().nullable().optional(),
  itemBrand: z.string().nullable().optional(),
  itemModel: z.string().nullable().optional(),
  batchNo: z.string().nullable().optional(),
  productName: z.string().nullable().optional(),
  quantity: z.number().int().positive(),
  fromCustodyStatus: z.string(),
  toCustodyStatus: z.string(),
  referenceType: inventoryReferenceTypeSchema,
  referenceId: z.number().int(),
  createdByAccountId: z.number().int().positive(),
  createdByAccountName: z.string().optional(),
  createdAt: z.string(),
});
export type InventoryMovementPublic = z.infer<typeof inventoryMovementPublicSchema>;

export const inventoryItemListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(200).default(20),
  q: z.string().optional(),
  productId: z.coerce.number().int().positive().optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  ownership: inventoryOwnershipSchema.optional(),
  custodyStatus: inventoryCustodyStatusSchema.optional(),
  intendedUse: inventoryIntendedUseSchema.optional(),
  qualityStatus: inventoryQualityStatusSchema.optional(),
  sellableOnly: z
    .preprocess((val) => val === 'true' || val === true || val === '1', z.boolean())
    .optional(),
  includeArchived: z
    .preprocess((val) => val === 'true' || val === true || val === '1', z.boolean())
    .optional(),
});
export type InventoryItemListQuery = z.infer<typeof inventoryItemListQuerySchema>;

export const inventoryBatchListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(200).default(20),
  q: z.string().optional(),
  productId: z.coerce.number().int().positive().optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  ownership: inventoryOwnershipSchema.optional(),
  custodyStatus: inventoryCustodyStatusSchema.optional(),
  qualityStatus: inventoryQualityStatusSchema.optional(),
  sellableOnly: z
    .preprocess((val) => val === 'true' || val === true || val === '1', z.boolean())
    .optional(),
});
export type InventoryBatchListQuery = z.infer<typeof inventoryBatchListQuerySchema>;

export const inventoryMovementListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(200).default(20),
  inventoryItemId: z.coerce.number().int().positive().optional(),
  inventoryBatchId: z.coerce.number().int().positive().optional(),
  movementType: inventoryMovementTypeSchema.optional(),
  referenceType: inventoryReferenceTypeSchema.optional(),
});
export type InventoryMovementListQuery = z.infer<typeof inventoryMovementListQuerySchema>;

export const correctSerialRequestSchema = z.object({
  newSerialNo: z.string().min(1, '序列号不能为空').max(128, '序列号过长'),
  reason: z.string().min(1, '请输入更正原因说明').max(500, '原因说明过长'),
  rowVersion: z.number().int().positive(),
});
export type CorrectSerialRequest = z.infer<typeof correctSerialRequestSchema>;

export const directInitialStockInRequestSchema = z.object({
  productId: z.number().int().positive('请选择产品'),
  supplierId: z.number().int().positive().nullable().optional(),
  intendedUse: inventoryIntendedUseSchema.default('sale'),
  serialItems: z
    .array(
      z.object({
        serialNo: z.string().min(1, '序列号不能为空').max(128),
        brand: z.string().optional(),
        model: z.string().optional(),
      }),
    )
    .optional(),
  batches: z
    .array(
      z.object({
        batchNo: z.string().optional(),
        quantity: z.number().int().positive('数量必须大于0'),
      }),
    )
    .optional(),
  notes: z.string().max(500).optional(),
  idempotencyKey: z.string().min(1, '幂等键不能为空').max(128),
});
export type DirectInitialStockInRequest = z.infer<typeof directInitialStockInRequestSchema>;
