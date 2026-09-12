export const PURCHASE_ORDER_STATUSES = ['draft', 'ordered', 'closed', 'cancelled'] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const PURCHASE_LOGISTICS_BATCH_STATUSES = [
  'pending',
  'in_transit',
  'customs',
  'arrived',
  'cancelled',
] as const;
export type PurchaseLogisticsBatchStatus = (typeof PURCHASE_LOGISTICS_BATCH_STATUSES)[number];

export const GOODS_RECEIPT_STATUSES = ['draft', 'confirmed', 'reversed'] as const;
export type GoodsReceiptStatus = (typeof GOODS_RECEIPT_STATUSES)[number];

export const GOODS_RECEIPT_QUALITY_STATUSES = [
  'pending_inspection',
  'qualified',
  'unqualified',
] as const;
export type GoodsReceiptQualityStatus = (typeof GOODS_RECEIPT_QUALITY_STATUSES)[number];

export const PURCHASE_ITEM_CHANGE_TYPES = ['quantity_cancel', 'price_change'] as const;
export type PurchaseItemChangeType = (typeof PURCHASE_ITEM_CHANGE_TYPES)[number];
