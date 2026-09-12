export const SUPPLY_ALLOCATION_SOURCE_TYPES = [
  'on_hand_item',
  'on_hand_batch',
  'purchase_item',
] as const;
export type SupplyAllocationSourceType = (typeof SUPPLY_ALLOCATION_SOURCE_TYPES)[number];

export const SUPPLY_ALLOCATION_STATUSES = ['active', 'released', 'consumed'] as const;
export type SupplyAllocationStatus = (typeof SUPPLY_ALLOCATION_STATUSES)[number];

export const SUPPLY_ALLOCATION_EVENT_TYPES = [
  'locked',
  'released',
  'converted_to_on_hand',
  'reassigned',
  'consumed',
] as const;
export type SupplyAllocationEventType = (typeof SUPPLY_ALLOCATION_EVENT_TYPES)[number];
