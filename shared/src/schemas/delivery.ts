import { z } from 'zod';
import { DELIVERY_ORDER_STATUSES } from '../enums/delivery';

export const deliveryItemInputSchema = z.object({
  contractItemId: z.number().int().positive(),
  targetAssetId: z.number().int().positive().optional(),
  inventoryItemId: z.number().int().positive().optional(),
  serialNo: z.string().trim().optional(),
  quantity: z.number().int().positive(),
}).superRefine((value, ctx) => {
  const hasIdentity =
    value.targetAssetId !== undefined ||
    value.inventoryItemId !== undefined ||
    (value.serialNo !== undefined && value.serialNo !== '');
  if (hasIdentity && value.quantity !== 1) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: '指定设备资产或序列号时交付数量必须为 1',
      path: ['quantity'],
    });
  }
});
export type DeliveryItemInput = z.infer<typeof deliveryItemInputSchema>;

export const createDeliveryOrderSchema = z.object({
  contractId: z.number().int().positive(),
  shippedDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '发货日期格式应为 YYYY-MM-DD'),
  carrierName: z.string().trim().max(100).optional(),
  trackingNo: z.string().trim().max(100).optional(),
  recipientName: z.string().trim().max(100).optional(),
  recipientPhone: z.string().trim().max(50).optional(),
  shippingAddress: z.string().trim().max(500).optional(),
  isDirectShip: z.boolean().optional().default(false),
  directPurchaseOrderId: z.number().int().positive().nullable().optional(),
  remark: z.string().trim().max(1000).optional(),
  items: z.array(deliveryItemInputSchema).min(1, '至少添加一项交付明细'),
  idempotencyKey: z.string().trim().min(1).max(128),
}).superRefine((value, ctx) => {
  if (value.isDirectShip !== Boolean(value.directPurchaseOrderId)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: '厂家直发标记与直发采购单必须同时设置',
      path: ['directPurchaseOrderId'],
    });
  }
});
export type CreateDeliveryOrderInput = z.infer<typeof createDeliveryOrderSchema>;

export const deliveryContractOptionSchema = z.object({
  contractItemId: z.number().int().positive(),
  seqNo: z.number().int().positive(),
  brandSnapshot: z.string(),
  modelSnapshot: z.string(),
  description: z.string(),
  contractQuantity: z.number().int().nonnegative(),
  shippedQuantity: z.number().int().nonnegative(),
  remainingQuantity: z.number().int().nonnegative(),
  lockedQuantity: z.number().int().nonnegative().optional(),
  createsCustomerAsset: z.boolean(),
  recommendedAssetIds: z.array(z.number().int().positive()).optional(),
  isContractSerialFixed: z.boolean().optional(),
  assets: z.array(
    z.object({
      id: z.number().int().positive(),
      serialNo: z.string(),
      assetId: z.number().int().positive().nullable().optional(),
      inventoryItemId: z.number().int().positive().nullable().optional(),
      source: z.enum(['asset', 'inventory', 'both']).optional(),
      isLocked: z.boolean().optional(),
      inboundDate: z.string().nullable().optional(),
    }),
  ),
});
export type DeliveryContractOption = z.infer<typeof deliveryContractOptionSchema>;

export const deliveryContractOptionsQuerySchema = z.object({
  contractId: z.coerce.number().int().positive(),
});
export type DeliveryContractOptionsQuery = z.infer<typeof deliveryContractOptionsQuerySchema>;

export const deliveryReceiptItemInputSchema = z.object({
  deliveryItemId: z.number().int().positive(),
  receivedQuantity: z.number().int().positive(),
});

export const receiveDeliveryOrderSchema = z.object({
  receiptDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '签收日期格式应为 YYYY-MM-DD'),
  recipientSignName: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(1000).optional(),
  items: z.array(deliveryReceiptItemInputSchema).min(1, '至少包含一项签收明细'),
  rowVersion: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(1).max(128),
}).superRefine((value, ctx) => {
  const ids = new Set<number>();
  value.items.forEach((item, index) => {
    if (ids.has(item.deliveryItemId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '同一交付明细不能重复提交',
        path: ['items', index, 'deliveryItemId'],
      });
    }
    ids.add(item.deliveryItemId);
  });
});
export type ReceiveDeliveryOrderInput = z.infer<typeof receiveDeliveryOrderSchema>;

export const cancelDeliveryOrderSchema = z.object({
  reason: z.string().trim().min(1, '请输入取消原因'),
  rowVersion: z.number().int().positive(),
});
export type CancelDeliveryOrderInput = z.infer<typeof cancelDeliveryOrderSchema>;

export const reverseDeliveryOrderSchema = z.object({
  reason: z.string().trim().min(1, '请输入冲销原因'),
  rowVersion: z.number().int().positive(),
});
export type ReverseDeliveryOrderInput = z.infer<typeof reverseDeliveryOrderSchema>;

export const updateDeliveryOrderSchema = z.object({
  shippedDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '发货日期格式应为 YYYY-MM-DD').optional(),
  carrierName: z.string().trim().max(100).nullable().optional(),
  trackingNo: z.string().trim().max(100).nullable().optional(),
  recipientName: z.string().trim().max(100).nullable().optional(),
  recipientPhone: z.string().trim().max(50).nullable().optional(),
  shippingAddress: z.string().trim().max(500).nullable().optional(),
  remark: z.string().trim().max(1000).nullable().optional(),
  rowVersion: z.number().int().positive('缺少并发版本号'),
});
export type UpdateDeliveryOrderInput = z.infer<typeof updateDeliveryOrderSchema>;

export const deliveryOrderQuerySchema = z.object({
  contractId: z.coerce.number().int().positive().optional(),
  status: z.enum(DELIVERY_ORDER_STATUSES).optional(),
  q: z.string().trim().optional(),
  page: z.coerce.number().int().positive().optional().default(1),
  pageSize: z.coerce.number().int().positive().max(100).optional().default(20),
});
export type DeliveryOrderQuery = z.infer<typeof deliveryOrderQuerySchema>;
