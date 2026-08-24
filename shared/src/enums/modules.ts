export const PERMISSION_MODULES = [
  'customer_map',
  'research',
  'opportunity',
  'work',
  'contract',
  'asset',
  'service',
  'dashboard',
  'system',
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];
