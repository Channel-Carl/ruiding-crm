export const ASSET_SOURCE_TYPES = ['our_contract', 'competitor', 'customer_reported', 'unknown'] as const;
export type AssetSourceType = (typeof ASSET_SOURCE_TYPES)[number];

export const ASSET_LIFECYCLE_STATUSES = [
  'planned',
  'delivering',
  'installing',
  'active',
  'repairing',
  'idle',
  'transferred',
  'retired',
] as const;
export type AssetLifecycleStatus = (typeof ASSET_LIFECYCLE_STATUSES)[number];

export const ASSET_HISTORY_EVENT_TYPES = [
  'created',
  'delivery',
  'installation',
  'acceptance',
  'transfer',
  'status_change',
  'service_summary',
  'retirement',
  'correction',
] as const;
export type AssetHistoryEventType = (typeof ASSET_HISTORY_EVENT_TYPES)[number];

/** Derived at query time; never stored. */
export const WARRANTY_VIEW_STATUSES = ['not_started', 'in_warranty', 'expiring', 'expired', 'unknown'] as const;
export type WarrantyViewStatus = (typeof WARRANTY_VIEW_STATUSES)[number];

export const SERVICE_CASE_TYPES = [
  'repair',
  'maintenance',
  'calibration',
  'consumable',
  'installation',
  'training',
  'inspection',
  'other',
] as const;
export type ServiceCaseType = (typeof SERVICE_CASE_TYPES)[number];

export const SERVICE_CASE_STATUSES = [
  'new',
  'diagnosing',
  'waiting_customer',
  'waiting_part',
  'scheduled',
  'in_progress',
  'resolved',
  'closed',
  'cancelled',
] as const;
export type ServiceCaseStatus = (typeof SERVICE_CASE_STATUSES)[number];

export const SERVICE_ACTION_TYPES = [
  'diagnosis',
  'communication',
  'onsite',
  'remote',
  'repair',
  'calibration',
  'training',
  'shipment',
  'note',
  'other',
] as const;
export type ServiceActionType = (typeof SERVICE_ACTION_TYPES)[number];

export const CHARGE_TYPES = ['warranty', 'paid', 'free_service', 'undecided'] as const;
export type ChargeType = (typeof CHARGE_TYPES)[number];

export const NOTIFICATION_TYPES = [
  'warranty_expiry',
  'payment_overdue',
  'task_due',
  'opportunity_stale',
  'opportunity_no_next_action',
  'service_schedule',
  'system',
  'maintenance_due',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_ENTITY_TYPES = [
  'asset',
  'payment_installment',
  'task',
  'opportunity',
  'service_case',
  'system',
] as const;
export type NotificationEntityType = (typeof NOTIFICATION_ENTITY_TYPES)[number];

export const JOB_NAMES = [
  'warranty_expiry',
  'payment_overdue',
  'task_due',
  'opportunity_no_next_action',
  'service_schedule',
  'maintenance_cleanup',
  'maintenance_due',
] as const;
export type JobName = (typeof JOB_NAMES)[number];

export const JOB_RUN_STATUSES = ['running', 'success', 'partial', 'failed'] as const;
export type JobRunStatus = (typeof JOB_RUN_STATUSES)[number];
