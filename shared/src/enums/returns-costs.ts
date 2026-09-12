export const SALES_RETURN_STATUSES = ['draft', 'received', 'inspected', 'completed', 'cancelled'] as const;
export type SalesReturnStatus = (typeof SALES_RETURN_STATUSES)[number];

export const SALES_RETURN_ACTIONS = ['refulfill', 'cancel_order', 'unsettled'] as const;
export type SalesReturnAction = (typeof SALES_RETURN_ACTIONS)[number];

export const PURCHASE_RETURN_STATUSES = ['draft', 'shipped', 'completed', 'cancelled'] as const;
export type PurchaseReturnStatus = (typeof PURCHASE_RETURN_STATUSES)[number];

export const INVENTORY_ADJUSTMENT_TYPES = [
  'stock_in_opening',
  'stock_in_found',
  'stock_out_loss',
  'stock_out_scrap',
  'quantity_correction',
] as const;
export type InventoryAdjustmentType = (typeof INVENTORY_ADJUSTMENT_TYPES)[number];

export const OPENING_BALANCE_STATUSES = ['draft', 'confirmed'] as const;
export type OpeningBalanceStatus = (typeof OPENING_BALANCE_STATUSES)[number];

export const COST_COMPONENT_TYPES = [
  'purchase_price',
  'freight_insurance',
  'customs_duty',
  'customs_clearance',
  'domestic_logistics',
  'other_direct',
] as const;
export type CostComponentType = (typeof COST_COMPONENT_TYPES)[number];

export const COST_ALLOCATION_METHODS = ['purchase_amount_ratio', 'manual'] as const;
export type CostAllocationMethod = (typeof COST_ALLOCATION_METHODS)[number];

export const COST_ALLOCATION_STATUSES = ['draft', 'confirmed', 'superseded'] as const;
export type CostAllocationStatus = (typeof COST_ALLOCATION_STATUSES)[number];

export const COST_CONFIRMATION_STATUSES = ['pending', 'estimated', 'confirmed'] as const;
export type CostConfirmationStatus = (typeof COST_CONFIRMATION_STATUSES)[number];
