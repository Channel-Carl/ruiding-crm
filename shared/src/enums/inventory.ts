export const INVENTORY_OWNERSHIP = ['company', 'customer', 'supplier'] as const;
export type InventoryOwnership = (typeof INVENTORY_OWNERSHIP)[number];

export const INVENTORY_CUSTODY_STATUS = [
  'company',
  'supplier',
  'in_transit',
  'customer',
  'repair_facility',
  'unknown',
] as const;
export type InventoryCustodyStatus = (typeof INVENTORY_CUSTODY_STATUS)[number];

export const INVENTORY_INTENDED_USE = ['sale', 'demo', 'internal'] as const;
export type InventoryIntendedUse = (typeof INVENTORY_INTENDED_USE)[number];

export const INVENTORY_QUALITY_STATUS = [
  'pending_inspection',
  'qualified',
  'repair',
  'unqualified',
  'scrapped',
] as const;
export type InventoryQualityStatus = (typeof INVENTORY_QUALITY_STATUS)[number];

export const INVENTORY_MOVEMENT_TYPE = [
  'receipt',
  'issue',
  'sales_return',
  'purchase_return',
  'adjustment',
  'reversal',
] as const;
export type InventoryMovementType = (typeof INVENTORY_MOVEMENT_TYPE)[number];

export const INVENTORY_REFERENCE_TYPE = [
  'goods_receipt',
  'delivery_order',
  'sales_return',
  'purchase_return',
  'inventory_adjustment',
  'initial_import',
] as const;
export type InventoryReferenceType = (typeof INVENTORY_REFERENCE_TYPE)[number];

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
