import { z } from 'zod';
import { SUPPORTED_CURRENCIES } from '../lib/currency';
import {
  GOODS_RECEIPT_QUALITY_STATUSES,
  GOODS_RECEIPT_STATUSES,
  PURCHASE_LOGISTICS_BATCH_STATUSES,
  PURCHASE_ORDER_STATUSES,
} from '../enums/procurement';

export const purchaseOrderItemInputSchema = z.object({
  productId: z.number().int().positive(),
  orderedQuantity: z.number().int().positive(),
  unitPriceCents: z.number().int().min(0),
  currency: z.enum(SUPPORTED_CURRENCIES).optional(),
  fxRate: z.number().int().positive().optional(),
  expectedDate: z.string().trim().optional(),
  remark: z.string().trim().max(500).optional(),
});
export type PurchaseOrderItemInput = z.infer<typeof purchaseOrderItemInputSchema>;

export const createPurchaseOrderSchema = z.object({
  supplierId: z.number().int().positive(),
  currency: z.enum(SUPPORTED_CURRENCIES).optional().default('CNY'),
  fxRate: z.number().int().positive().optional(),
  expectedDeliveryDate: z.string().trim().optional(),
  isDirectShip: z.boolean().optional().default(false),
  directContractId: z.number().int().positive().nullable().optional(),
  remark: z.string().trim().max(1000).optional(),
  items: z.array(purchaseOrderItemInputSchema).min(1, '至少添加一项采购明细'),
}).superRefine((input, ctx) => {
  if (input.currency !== 'CNY' && input.fxRate === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['fxRate'],
      message: '非人民币采购必须填写对人民币汇率',
    });
  }
  if (input.currency === 'CNY' && input.fxRate !== undefined && input.fxRate !== 100_000_000) {
    ctx.addIssue({
      code: 'custom',
      path: ['fxRate'],
      message: '人民币汇率必须为 1.00000000',
    });
  }
  input.items.forEach((item, index) => {
    if (item.currency !== undefined && item.currency !== input.currency) {
      ctx.addIssue({
        code: 'custom',
        path: ['items', index, 'currency'],
        message: '采购明细币种必须与采购单一致',
      });
    }
    if (item.fxRate !== undefined && item.fxRate !== (input.fxRate ?? 100_000_000)) {
      ctx.addIssue({
        code: 'custom',
        path: ['items', index, 'fxRate'],
        message: '采购明细汇率必须与采购单一致',
      });
    }
  });
}).transform((input) => ({
  ...input,
  fxRate: input.fxRate ?? 100_000_000,
}));
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;

export const updatePurchaseOrderSchema = z.object({
  supplierId: z.number().int().positive().optional(),
  currency: z.enum(SUPPORTED_CURRENCIES).optional(),
  fxRate: z.number().int().positive().optional(),
  expectedDeliveryDate: z.string().trim().nullable().optional(),
  isDirectShip: z.boolean().optional(),
  directContractId: z.number().int().positive().nullable().optional(),
  remark: z.string().trim().max(1000).nullable().optional(),
  items: z.array(purchaseOrderItemInputSchema).min(1).optional(),
  rowVersion: z.number().int().positive(),
});
export type UpdatePurchaseOrderInput = z.infer<typeof updatePurchaseOrderSchema>;

export const orderPurchaseOrderSchema = z.object({
  orderDate: z.string().trim().optional(),
  rowVersion: z.number().int().positive(),
});
export type OrderPurchaseOrderInput = z.infer<typeof orderPurchaseOrderSchema>;

export const cancelPurchaseOrderSchema = z.object({
  reason: z.string().trim().min(1, '请输入取消原因'),
  rowVersion: z.number().int().positive(),
});
export type CancelPurchaseOrderInput = z.infer<typeof cancelPurchaseOrderSchema>;

export const createLogisticsBatchSchema = z.object({
  purchaseOrderId: z.number().int().positive(),
  carrierName: z.string().trim().max(100).optional(),
  trackingNo: z.string().trim().max(100).optional(),
  isCrossBorder: z.boolean().optional().default(false),
  shippedDate: z.string().trim().optional(),
  estimatedArrivalDate: z.string().trim().optional(),
  status: z.enum(PURCHASE_LOGISTICS_BATCH_STATUSES).optional().default('pending'),
  remark: z.string().trim().max(500).optional(),
});
export type CreateLogisticsBatchInput = z.infer<typeof createLogisticsBatchSchema>;

export const updateLogisticsBatchSchema = z.object({
  carrierName: z.string().trim().max(100).optional(),
  trackingNo: z.string().trim().max(100).optional(),
  isCrossBorder: z.boolean().optional(),
  shippedDate: z.string().trim().nullable().optional(),
  estimatedArrivalDate: z.string().trim().nullable().optional(),
  actualArrivalDate: z.string().trim().nullable().optional(),
  status: z.enum(PURCHASE_LOGISTICS_BATCH_STATUSES).optional(),
  remark: z.string().trim().max(500).nullable().optional(),
});
export type UpdateLogisticsBatchInput = z.infer<typeof updateLogisticsBatchSchema>;

export const goodsReceiptItemInputSchema = z.object({
  purchaseOrderItemId: z.number().int().positive(),
  quantity: z.number().int().positive(),
  qualityStatus: z.enum(GOODS_RECEIPT_QUALITY_STATUSES).default('qualified'),
  inventoryMode: z.enum(['serial', 'batch']),
  serialNos: z.array(z.string().trim().min(1)).optional(),
  batchNo: z.string().trim().optional(),
});
export type GoodsReceiptItemInput = z.infer<typeof goodsReceiptItemInputSchema>;

export const createGoodsReceiptSchema = z.object({
  purchaseOrderId: z.number().int().positive(),
  logisticsBatchId: z.number().int().positive().nullable().optional(),
  receiptDate: z.string().trim().min(1, '请输入收货日期'),
  remark: z.string().trim().max(500).optional(),
  items: z.array(goodsReceiptItemInputSchema).min(1, '至少包含一项收货明细'),
  idempotencyKey: z.string().trim().min(1, '需要幂等键'),
});
export type CreateGoodsReceiptInput = z.infer<typeof createGoodsReceiptSchema>;

export const cancelPurchaseOrderItemQuantitySchema = z.object({
  cancelQuantity: z.number().int().positive(),
  reason: z.string().trim().min(1, '请输入变更原因').max(500),
  rowVersion: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(1, '需要幂等键').max(128),
});
export type CancelPurchaseOrderItemQuantityInput = z.infer<typeof cancelPurchaseOrderItemQuantitySchema>;

export const changePurchaseOrderItemPriceSchema = z.object({
  unitPriceCents: z.number().int().min(0),
  reason: z.string().trim().min(1, '请输入变更原因').max(500),
  rowVersion: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(1, '需要幂等键').max(128),
});
export type ChangePurchaseOrderItemPriceInput = z.infer<typeof changePurchaseOrderItemPriceSchema>;

export const reverseGoodsReceiptSchema = z.object({
  reason: z.string().trim().min(1, '请输入冲销原因').max(500),
  rowVersion: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(1, '需要幂等键').max(128),
});
export type ReverseGoodsReceiptInput = z.infer<typeof reverseGoodsReceiptSchema>;

export const purchaseOrderQuerySchema = z.object({
  q: z.string().trim().optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  status: z.enum(PURCHASE_ORDER_STATUSES).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
});
export type PurchaseOrderQuery = z.infer<typeof purchaseOrderQuerySchema>;

export const goodsReceiptQuerySchema = z.object({
  purchaseOrderId: z.coerce.number().int().positive().optional(),
  status: z.enum(GOODS_RECEIPT_STATUSES).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
});
export type GoodsReceiptQuery = z.infer<typeof goodsReceiptQuerySchema>;
