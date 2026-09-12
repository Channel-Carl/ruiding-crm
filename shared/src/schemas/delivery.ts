import { z } from 'zod';
import { DELIVERY_ORDER_STATUSES } from '../enums/delivery';

export const deliveryItemInputSchema = z.object({
  contractItemId: z.number().int().positive(),
  inventoryItemId: z.number().int().positive().optional(),
  inventoryBatchId: z.number().int().positive().optional(),
  targetAssetId: z.number().int().positive().optional(),
  quantity: z.number().int().positive(),
});
export type DeliveryItemInput = z.infer<typeof deliveryItemInputSchema>;

export const createDeliveryOrderSchema = z.object({
  contractId: z.number().int().positive(),
  carrierName: z.string().trim().max(100).optional(),
  trackingNo: z.string().trim().max(100).optional(),
  recipientName: z.string().trim().max(100).optional(),
  recipientPhone: z.string().trim().max(50).optional(),
  shippingAddress: z.string().trim().max(500).optional(),
  isDirectShip: z.boolean().optional().default(false),
  directPurchaseOrderId: z.number().int().positive().nullable().optional(),
  remark: z.string().trim().max(1000).optional(),
  items: z.array(deliveryItemInputSchema).min(1, '至少添加一项交付明细'),
});
export type CreateDeliveryOrderInput = z.infer<typeof createDeliveryOrderSchema>;

export const updateDeliveryOrderSchema = z.object({
  carrierName: z.string().trim().max(100).nullable().optional(),
  trackingNo: z.string().trim().max(100).nullable().optional(),
  recipientName: z.string().trim().max(100).nullable().optional(),
  recipientPhone: z.string().trim().max(50).nullable().optional(),
  shippingAddress: z.string().trim().max(500).nullable().optional(),
  remark: z.string().trim().max(1000).nullable().optional(),
  items: z.array(deliveryItemInputSchema).min(1).optional(),
  rowVersion: z.number().int().positive(),
});
export type UpdateDeliveryOrderInput = z.infer<typeof updateDeliveryOrderSchema>;

export const shipDeliveryOrderSchema = z.object({
  shippedDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '发货日期格式应为 YYYY-MM-DD'),
  carrierName: z.string().trim().max(100).optional(),
  trackingNo: z.string().trim().max(100).optional(),
  idempotencyKey: z.string().trim().max(128).optional(),
  rowVersion: z.number().int().positive(),
});
export type ShipDeliveryOrderInput = z.infer<typeof shipDeliveryOrderSchema>;

export const deliveryReceiptItemInputSchema = z.object({
  deliveryItemId: z.number().int().positive(),
  receivedQuantity: z.number().int().positive(),
});

export const receiveDeliveryOrderSchema = z.object({
  receiptDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '签收日期格式应为 YYYY-MM-DD'),
  recipientSignName: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(1000).optional(),
  items: z.array(deliveryReceiptItemInputSchema).min(1, '至少包含一项签收明细'),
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

export const deliveryOrderQuerySchema = z.object({
  contractId: z.coerce.number().int().positive().optional(),
  status: z.enum(DELIVERY_ORDER_STATUSES).optional(),
  q: z.string().trim().optional(),
  page: z.coerce.number().int().positive().optional().default(1),
  pageSize: z.coerce.number().int().positive().max(100).optional().default(20),
});
export type DeliveryOrderQuery = z.infer<typeof deliveryOrderQuerySchema>;
