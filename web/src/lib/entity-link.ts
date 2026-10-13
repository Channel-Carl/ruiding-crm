/**
 * Maps entity type and ID to the appropriate in-app frontend detail page route.
 */
export function resolveAuditEntityLink(entityType: string, entityId: number | null): string | null {
  if (!entityId) return null;

  switch (entityType) {
    case 'contract':
      return `/contracts/${entityId}`;
    case 'organization_unit':
    case 'organization':
      return `/customer-map?id=${entityId}`;
    case 'contact':
      return `/contacts?contactId=${entityId}`;
    case 'opportunity':
      return `/opportunities/${entityId}`;
    case 'asset':
      return `/assets/${entityId}`;
    case 'service_case':
      return `/service-cases/${entityId}`;
    case 'delivery_order':
      return `/deliveries/${entityId}`;
    case 'purchase_order':
      return `/purchase-orders/${entityId}`;
    case 'supplier':
      return `/suppliers/${entityId}`;
    case 'inventory_item':
      return `/inventory/items/${entityId}`;
    case 'account':
      return `/system/accounts`;
    case 'product':
      return `/system/products`;
    case 'activity':
      return `/workbench?tab=activities&activityId=${entityId}`;
    case 'task':
      return `/workbench?tab=tasks&taskId=${entityId}`;
    default:
      return null;
  }
}
