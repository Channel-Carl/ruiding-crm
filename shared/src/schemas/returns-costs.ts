import { z } from 'zod';
import {
  COST_ALLOCATION_METHODS,
  COST_COMPONENT_TYPES,
  COST_CONFIRMATION_STATUSES,
  INVENTORY_ADJUSTMENT_TYPES,
  SALES_RETURN_ACTIONS,
  SALES_RETURN_STATUSES,
} from '../enums/returns-costs';

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  pageSize: z.coerce.number().int().positive().max(100).optional().default(20),
});

// 1. 销售退回
export const salesReturnItemInputSchema = z.object({
  deliveryItemId: z.number().int().positive(),
  inventoryItemId: z.number().int().positive().optional(),
  quantity: z.number().int().positive(),
  notes: z.string().trim().max(500).optional(),
});
export type SalesReturnItemInput = z.infer<typeof salesReturnItemInputSchema>;

export const createSalesReturnSchema = z.object({
  contractId: z.number().int().positive(),
  deliveryOrderId: z.number().int().positive(),
  returnDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '退回日期格式应为 YYYY-MM-DD'),
  reason: z.string().trim().min(1, '退回原因必填').max(500),
  actionAfterInspection: z.enum(SALES_RETURN_ACTIONS).default('refulfill'),
  items: z.array(salesReturnItemInputSchema).min(1, '至少添加一项退回明细'),
});
export type CreateSalesReturnInput = z.infer<typeof createSalesReturnSchema>;

export const inspectSalesReturnItemSchema = z.object({
  id: z.number().int().positive(),
  qualityStatus: z.enum(['qualified', 'repair', 'unqualified', 'scrapped']),
  notes: z.string().trim().max(500).optional(),
});

export const inspectSalesReturnSchema = z.object({
  actionAfterInspection: z.enum(SALES_RETURN_ACTIONS),
  items: z.array(inspectSalesReturnItemSchema).min(1),
  rowVersion: z.number().int().positive(),
});
export type InspectSalesReturnInput = z.infer<typeof inspectSalesReturnSchema>;

export const completeSalesReturnSchema = z.object({
  rowVersion: z.number().int().positive(),
});
export type CompleteSalesReturnInput = z.infer<typeof completeSalesReturnSchema>;

export const querySalesReturnSchema = paginationQuerySchema.extend({
  contractId: z.coerce.number().int().positive().optional(),
  status: z.enum(SALES_RETURN_STATUSES).optional(),
});
export type QuerySalesReturnInput = z.infer<typeof querySalesReturnSchema>;

// 2. 采购退货
export const purchaseReturnItemInputSchema = z.object({
  goodsReceiptItemId: z.number().int().positive(),
  inventoryItemId: z.number().int().positive().optional(),
  inventoryBatchId: z.number().int().positive().optional(),
  quantity: z.number().int().positive(),
  refundAmountCents: z.number().int().nonnegative().default(0),
});
export type PurchaseReturnItemInput = z.infer<typeof purchaseReturnItemInputSchema>;

export const createPurchaseReturnSchema = z.object({
  supplierId: z.number().int().positive(),
  goodsReceiptId: z.number().int().positive(),
  returnDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '退货日期格式应为 YYYY-MM-DD'),
  reason: z.string().trim().min(1, '退货原因必填').max(500),
  items: z.array(purchaseReturnItemInputSchema).min(1, '至少添加一项退货明细'),
});
export type CreatePurchaseReturnInput = z.infer<typeof createPurchaseReturnSchema>;

export const shipPurchaseReturnSchema = z.object({
  rowVersion: z.number().int().positive(),
});
export type ShipPurchaseReturnInput = z.infer<typeof shipPurchaseReturnSchema>;

export const queryPurchaseReturnSchema = paginationQuerySchema.extend({
  supplierId: z.coerce.number().int().positive().optional(),
});
export type QueryPurchaseReturnInput = z.infer<typeof queryPurchaseReturnSchema>;

// 3. 库存调整（管理员专用）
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

// 4. 期初库存
export const createOpeningBalanceSchema = z.object({
  productId: z.number().int().positive(),
  inventoryMode: z.enum(['serial', 'batch']),
  quantity: z.number().int().positive(),
  unitCostCents: z.number().int().nonnegative().default(0),
  currency: z.string().trim().default('CNY'),
  notes: z.string().trim().max(500).optional(),
});
export type CreateOpeningBalanceInput = z.infer<typeof createOpeningBalanceSchema>;

export const queryOpeningBalanceSchema = paginationQuerySchema.extend({
  productId: z.coerce.number().int().positive().optional(),
});
export type QueryOpeningBalanceInput = z.infer<typeof queryOpeningBalanceSchema>;

// 5. 成本组件与分摊
export const createCostComponentSchema = z.object({
  componentType: z.enum(COST_COMPONENT_TYPES),
  purchaseOrderId: z.number().int().positive().optional(),
  goodsReceiptId: z.number().int().positive().optional(),
  deliveryOrderId: z.number().int().positive().optional(),
  amountCents: z.number().int().nonnegative(),
  currency: z.string().trim().default('CNY'),
  fxRate: z.number().int().positive().default(100000000),
  cnyAmountCents: z.number().int().nonnegative(),
  isEstimated: z.boolean().default(false),
  evidenceNotes: z.string().trim().max(1000).optional(),
});
export type CreateCostComponentInput = z.infer<typeof createCostComponentSchema>;

export const allocateCostEntrySchema = z.object({
  targetType: z.enum(['inventory_item', 'inventory_batch']),
  inventoryItemId: z.number().int().positive().optional(),
  inventoryBatchId: z.number().int().positive().optional(),
  allocatedCnyCents: z.number().int().nonnegative(),
});

export const allocateCostSchema = z.object({
  costComponentId: z.number().int().positive(),
  allocationMethod: z.enum(COST_ALLOCATION_METHODS).default('purchase_amount_ratio'),
  entries: z.array(allocateCostEntrySchema).min(1, '至少包含一项分摊目标'),
});
export type AllocateCostInput = z.infer<typeof allocateCostSchema>;

export const confirmCostSchema = z.object({
  targetType: z.enum(['inventory_item', 'inventory_batch']),
  targetId: z.number().int().positive(),
  confirmationStatus: z.enum(COST_CONFIRMATION_STATUSES),
  totalCostCnyCents: z.number().int().nonnegative(),
  notes: z.string().trim().max(500).optional(),
});
export type ConfirmCostInput = z.infer<typeof confirmCostSchema>;
