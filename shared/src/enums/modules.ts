export const PERMISSION_MODULES = [
  'customer_map',
  'research',
  'opportunity',
  'work',
  'contract',
  'payment',
  'asset',
  'service',
  'dashboard',
  'system',
  'procurement',
  'inventory',
  'delivery',
  'supply_cost',
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];
