import { z } from 'zod';
import {
  INVENTORY_ADJUSTMENT_TYPES,
  INVENTORY_CUSTODY_STATUS,
  INVENTORY_INTENDED_USE,
  INVENTORY_MOVEMENT_TYPE,
  INVENTORY_OWNERSHIP,
  INVENTORY_QUALITY_STATUS,
  INVENTORY_REFERENCE_TYPE,
  OPENING_BALANCE_STATUSES,
} from '../enums/inventory';
import { currencyCodeSchema } from '../lib/currency';
import { businessDateSchema } from './common';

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
  specification: z.string().optional(),
  productCategory: z.string().optional(),
  supplierId: z.number().int().positive().nullable(),
  supplierName: z.string().nullable().optional(),
  ownership: inventoryOwnershipSchema,
  custodyStatus: inventoryCustodyStatusSchema,
  intendedUse: inventoryIntendedUseSchema,
  qualityStatus: inventoryQualityStatusSchema,
  receiptItemId: z.number().int().positive().nullable(),
  inboundDate: z.string(),
  inboundCostCents: z.number().int().nonnegative().optional(),
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  archivedByAccountId: z.number().int().positive().nullable(),
  isAllocated: z.boolean(),
  isSellable: z.boolean(),
  activeAssetId: z.number().int().positive().nullable().optional(),
  activeAssetCustomerName: z.string().nullable().optional(),
  allocatedContractId: z.number().int().positive().nullable().optional(),
  allocatedContractNo: z.string().nullable().optional(),
  allocatedContractTitle: z.string().nullable().optional(),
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
  brand: z.string().optional(),
  model: z.string().optional(),
  productBrand: z.string().optional(),
  productModel: z.string().optional(),
  productName: z.string().optional(),
  specification: z.string().optional(),
  productCategory: z.string().optional(),
  productUnit: z.string().nullable().optional(),
  supplierId: z.number().int().positive().nullable(),
  supplierName: z.string().nullable().optional(),
  receiptItemId: z.number().int().positive().nullable(),
  inboundDate: z.string(),
  onHandQuantity: z.number().int().nonnegative(),
  allocatedQuantity: z.number().int().nonnegative(),
  availableQuantity: z.number().int().nonnegative(),
  ownership: inventoryOwnershipSchema,
  custodyStatus: inventoryCustodyStatusSchema,
  intendedUse: inventoryIntendedUseSchema,
  qualityStatus: inventoryQualityStatusSchema,
  inboundCostCents: z.number().int().nonnegative().optional(),
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  isSellable: z.boolean(),
});
export type InventoryBatchPublic = z.infer<typeof inventoryBatchPublicSchema>;

export const inventoryBatchGroupPublicSchema = inventoryBatchPublicSchema.pick({
  productId: true,
  brand: true,
  model: true,
  productName: true,
  specification: true,
  productUnit: true,
  onHandQuantity: true,
  allocatedQuantity: true,
  availableQuantity: true,
}).extend({
  batches: z.array(inventoryBatchPublicSchema),
});
export type InventoryBatchGroupPublic = z.infer<typeof inventoryBatchGroupPublicSchema>;

export const inventoryBatchGroupListResponseSchema = z.object({
  items: z.array(inventoryBatchGroupPublicSchema),
  total: z.number().int().nonnegative(),
});
export type InventoryBatchGroupListResponse = z.infer<typeof inventoryBatchGroupListResponseSchema>;

export const inventoryBatchContractAllocationPublicSchema = z.object({
  contractId: z.number().int().positive(),
  contractNo: z.string(),
  contractTitle: z.string(),
  allocatedQuantity: z.number().int().positive(),
});
export type InventoryBatchContractAllocationPublic = z.infer<
  typeof inventoryBatchContractAllocationPublicSchema
>;

export const inventoryBatchDetailPublicSchema = inventoryBatchPublicSchema.extend({
  contractAllocations: z.array(inventoryBatchContractAllocationPublicSchema),
});
export type InventoryBatchDetailPublic = z.infer<typeof inventoryBatchDetailPublicSchema>;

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

export const inventoryCustodyStatusFilterSchema = z.enum([...INVENTORY_CUSTODY_STATUS, 'all'] as const);
export type InventoryCustodyStatusFilter = z.infer<typeof inventoryCustodyStatusFilterSchema>;

export const inventoryItemListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(200).default(20),
  q: z.string().optional(),
  productId: z.coerce.number().int().positive().optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  ownership: inventoryOwnershipSchema.optional(),
  custodyStatus: inventoryCustodyStatusFilterSchema.optional(),
  intendedUse: inventoryIntendedUseSchema.optional(),
  qualityStatus: inventoryQualityStatusSchema.optional(),
  sellableOnly: z
    .preprocess((val) => val === 'true' || val === true || val === '1', z.boolean())
    .optional(),
  includeArchived: z
    .preprocess((val) => val === 'true' || val === true || val === '1', z.boolean())
    .optional(),
  sort: z.enum(['inbound_asc']).optional(),
});
export type InventoryItemListQuery = z.infer<typeof inventoryItemListQuerySchema>;

/** Current sellable stock, grouped by concrete product and ledger track. */
export type InventoryProductAvailability = {
  productId: number;
  brand: string;
  model: string;
  productName: string;
  specification: string;
  unit: string | null;
  inventoryMode: 'serial' | 'batch';
  availableQuantity: number;
};

export const inventoryBatchListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(200).default(20),
  q: z.string().optional(),
  productId: z.coerce.number().int().positive().optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  ownership: inventoryOwnershipSchema.optional(),
  custodyStatus: inventoryCustodyStatusFilterSchema.optional(),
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

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  pageSize: z.coerce.number().int().positive().max(100).optional().default(20),
});

// 库存调整（管理员专用）
export const createInventoryAdjustmentSchema = z.object({
  adjustmentType: z.enum(INVENTORY_ADJUSTMENT_TYPES),
  inventoryItemId: z.number().int().positive().optional(),
  inventoryBatchId: z.number().int().positive().optional(),
  quantityDelta: z.number().int().refine((val) => val !== 0, '调整数量增量不能为 0'),
  reason: z.string().trim().min(1, '调整原因必填').max(500),
  evidenceNotes: z.string().trim().min(1, '证据或说明必填').max(1000),
});
export type CreateInventoryAdjustmentInput = z.infer<typeof createInventoryAdjustmentSchema>;

export const queryInventoryAdjustmentSchema = paginationQuerySchema.extend({
  adjustmentType: z.enum(INVENTORY_ADJUSTMENT_TYPES).optional(),
});
export type QueryInventoryAdjustmentInput = z.infer<typeof queryInventoryAdjustmentSchema>;

// 期初库存
export const createOpeningBalanceSchema = z.object({
  productId: z.number().int().positive(),
  inventoryMode: z.enum(['serial', 'batch']),
  quantity: z.number().int().positive(),
  unitCostCents: z.number().int().positive('进货成本必填且必须大于 0'),
  currency: currencyCodeSchema.default('CNY'),
  inboundDate: businessDateSchema,
  notes: z.string().trim().max(500).optional(),
});
export type CreateOpeningBalanceInput = z.input<typeof createOpeningBalanceSchema>;

export const queryOpeningBalanceSchema = paginationQuerySchema.extend({
  productId: z.coerce.number().int().positive().optional(),
});
export type QueryOpeningBalanceInput = z.infer<typeof queryOpeningBalanceSchema>;

/** 序列号型期初库存必须在确认时逐台登记真实序列号。 */
export const confirmOpeningBalanceSchema = z.object({
  serialNos: z.array(z.string().trim().min(1, '序列号不能为空')).optional(),
});
export type ConfirmOpeningBalanceInput = z.infer<typeof confirmOpeningBalanceSchema>;

export const openingBalancePublicSchema = z.object({
  id: z.number().int().positive(),
  productId: z.number().int().positive(),
  productBrand: z.string(),
  productModel: z.string(),
  productName: z.string(),
  specification: z.string().optional(),
  inventoryMode: z.enum(['serial', 'batch']),
  quantity: z.number().int().positive(),
  unitCostCents: z.number().int().nonnegative(),
  currency: z.string(),
  status: z.enum(OPENING_BALANCE_STATUSES),
  confirmedByAccountId: z.number().int().positive().nullable(),
  confirmedByAccountName: z.string().nullable().optional(),
  inboundDate: z.string(),
  notes: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OpeningBalancePublic = z.infer<typeof openingBalancePublicSchema>;

export const openingBalanceListResponseSchema = z.object({
  items: z.array(openingBalancePublicSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});
export type OpeningBalanceListResponse = z.infer<typeof openingBalanceListResponseSchema>;
