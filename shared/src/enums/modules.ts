export const PERMISSION_MODULES = [
  'customer_map',
  'research',
  'opportunity',
  'work',
  'contract',
  'payment',
  'monthly_profit',
  'asset',
  'service',
  'dashboard',
  'system',
  'procurement',
  'inventory',
  'delivery',
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];
