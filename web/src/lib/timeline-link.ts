import type { TimelineEvent } from '@ruiding/shared';

/** Resolve a timeline row to a useful in-app route (API link is only module-level). */
export function resolveTimelineEventLink(event: TimelineEvent): string {
  const sourceType = event.sourceEntity.type;
  const sourceId = event.sourceEntity.id;
  const root = event.rootEntity;

  if (sourceType === 'activity') {
    return `/workbench?tab=activities&activityId=${sourceId}`;
  }
  if (sourceType === 'task') {
    return `/workbench?tab=tasks&taskId=${sourceId}`;
  }
  if (sourceType === 'service_case' || sourceType === 'service_case_audit') {
    return `/service-cases/${sourceId}`;
  }
  if (sourceType === 'service_action' && root.type === 'service_case') {
    return `/service-cases/${root.id}`;
  }
  if (
    (sourceType === 'contract' || sourceType === 'contract_audit' || sourceType === 'payment_receipt') &&
    root.type === 'contract'
  ) {
    return `/contracts/${root.id}`;
  }
  if (sourceType === 'opportunity_stage' && root.type === 'opportunity') {
    return `/opportunities/${root.id}`;
  }
  if (sourceType === 'asset_history' && root.type === 'asset') {
    return `/assets/${root.id}`;
  }

  if (root.type === 'organization_unit') return `/customer-map?id=${root.id}`;
  if (root.type === 'contact') return `/contacts?contactId=${root.id}`;
  if (root.type === 'opportunity') return `/opportunities/${root.id}`;
  if (root.type === 'contract') return `/contracts/${root.id}`;
  if (root.type === 'asset') return `/assets/${root.id}`;
  if (root.type === 'service_case') return `/service-cases/${root.id}`;

  return event.link;
}
