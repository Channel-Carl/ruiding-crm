export const ORGANIZATION_TYPES = [
  'university',
  'research_institute',
  'academy',
  'college',
  'department',
  'laboratory',
  'research_group',
  'station',
  'enterprise',
  'government',
  'other',
] as const;

export type OrganizationType = (typeof ORGANIZATION_TYPES)[number];

export const ORGANIZATION_IMPORTANCE = ['key', 'normal', 'low'] as const;

export type OrganizationImportance = (typeof ORGANIZATION_IMPORTANCE)[number];

export const MERGE_ENTITY_TYPES = ['organization_unit', 'contact', 'asset'] as const;

export type MergeEntityType = (typeof MERGE_ENTITY_TYPES)[number];
