export const PURCHASE_ORDER_STATUSES = ['draft', 'ordered', 'closed', 'cancelled'] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const GOODS_RECEIPT_STATUSES = ['draft', 'confirmed', 'reversed'] as const;
export type GoodsReceiptStatus = (typeof GOODS_RECEIPT_STATUSES)[number];

export const GOODS_RECEIPT_QUALITY_STATUSES = [
  'pending_inspection',
  'qualified',
  'unqualified',
] as const;
export type GoodsReceiptQualityStatus = (typeof GOODS_RECEIPT_QUALITY_STATUSES)[number];
