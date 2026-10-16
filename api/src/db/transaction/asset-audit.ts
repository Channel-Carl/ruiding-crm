import { auditObjectSql, auditStatement, type AuditSource } from './audit-and-settings';

export const ASSET_AUDIT_COLUMNS = {
  warrantyStartDate: 'warranty_start_date',
  warrantyUntil: 'warranty_until',
  lifecycleStatus: 'lifecycle_status',
  id: 'id',
  sourceType: 'source_type',
  contractItemId: 'contract_item_id',
  productId: 'product_id',
  brand: 'brand',
  model: 'model',
  serialNo: 'serial_no',
  ownerOrganizationUnitId: 'owner_organization_unit_id',
  installedOrganizationUnitId: 'installed_organization_unit_id',
  custodianContactId: 'custodian_contact_id',
  quantity: 'quantity',
  purchaseDate: 'purchase_date',
  deliveryDate: 'delivery_date',
  installDate: 'install_date',
  acceptanceDate: 'acceptance_date',
  serviceOwnerAccountId: 'service_owner_account_id',
  lastServiceDate: 'last_service_date',
  nextServiceDueDate: 'next_service_due_date',
  conditionNote: 'condition_note',
  remark: 'remark',
  rowVersion: 'row_version',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  archivedAt: 'archived_at',
};

export function assetStoredSnapshot(
  overrides: Record<string, { sql: string; params?: unknown[] }> = {},
) {
  return auditObjectSql({
    ...Object.fromEntries(
      Object.entries(ASSET_AUDIT_COLUMNS).map(([key, column]) => [key, { sql: `a.${column}` }]),
    ),
    ...overrides,
  });
}

export function assetHistoryAudit(source: AuditSource, operationId: string) {
  return auditStatement({
    ...source,
    action: 'asset_history.create',
    entityType: 'asset_history',
    entityId: { sql: 'h.id', params: [] },
    after: auditObjectSql(
      Object.fromEntries(
        Object.entries({
          id: 'id',
          assetId: 'asset_id',
          eventType: 'event_type',
          eventDate: 'event_date',
          fromOrganizationUnitId: 'from_organization_unit_id',
          toOrganizationUnitId: 'to_organization_unit_id',
          fromStatus: 'from_status',
          toStatus: 'to_status',
          description: 'description',
          createdByAccountId: 'created_by_account_id',
          createdAt: 'created_at',
        }).map(([key, column]) => [key, { sql: `h.${column}` }]),
      ),
    ),
    metadata: { ...source.metadata, causedByOperationId: operationId },
    rowSource: {
      sql: 'FROM asset_history h WHERE h.id=last_insert_rowid() AND changes()=1',
      params: [],
    },
  });
}
