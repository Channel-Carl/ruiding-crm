export const DELIVERY_ORDER_STATUSES = [
  'draft',
  'ready',
  'shipped',
  'delivered',
  'cancelled',
  'reversed',
] as const;
export type DeliveryOrderStatus = (typeof DELIVERY_ORDER_STATUSES)[number];
