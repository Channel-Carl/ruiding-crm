import { auditObjectSql, auditStatement, type AuditSource } from './audit-and-settings';
const CONTRACT_CHILD_COLUMNS = {
  contract_opportunity: {
    contractId: 'contract_id',
    opportunityId: 'opportunity_id',
    createdAt: 'created_at',
    createdByAccountId: 'created_by_account_id',
  },
  contract_party: {
    id: 'id',
    contractId: 'contract_id',
    organizationUnitId: 'organization_unit_id',
    role: 'role',
    nameSnapshot: 'name_snapshot',
    addressSnapshot: 'address_snapshot',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
  contract_item: {
    id: 'id',
    contractId: 'contract_id',
    seqNo: 'seq_no',
    productId: 'product_id',
    brandSnapshot: 'brand_snapshot',
    modelSnapshot: 'model_snapshot',
    description: 'description',
    quantity: 'quantity',
    unitPriceCents: 'unit_price_cents',
    amountCents: 'amount_cents',
    warrantyMonths: 'warranty_months',
    warrantyStartRule: 'warranty_start_rule',
    specifiedWarrantyStartDate: 'specified_warranty_start_date',
    requiredDeliveryDate: 'required_delivery_date',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
  payment_installment: {
    id: 'id',
    contractId: 'contract_id',
    seqNo: 'seq_no',
    name: 'name',
    dueDate: 'due_date',
    amountCents: 'amount_cents',
    conditionText: 'condition_text',
    cancelledAt: 'cancelled_at',
    cancelledByAccountId: 'cancelled_by_account_id',
    cancelReason: 'cancel_reason',
    rowVersion: 'row_version',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
} as const;
type ContractChild = keyof typeof CONTRACT_CHILD_COLUMNS;
export function contractChildSnapshot(
  table: ContractChild,
  overrides: Record<string, { sql: string; params?: unknown[] }> = {},
) {
  return auditObjectSql({
    ...Object.fromEntries(
      Object.entries(CONTRACT_CHILD_COLUMNS[table]).map(([key, column]) => [
        key,
        { sql: `r.${column}` },
      ]),
    ),
    ...overrides,
  });
}
export function contractChildAudit(
  db: D1Database,
  source: AuditSource,
  operationId: string,
  table: ContractChild,
  action: 'create' | 'remove' | 'update',
  where: string,
  params: unknown[],
  overrides: Record<string, { sql: string; params?: unknown[] }> = {},
) {
  const audit = auditStatement({
    ...source,
    action: `${table}.${action}`,
    entityType: table,
    entityId: table === 'contract_opportunity' ? null : { sql: 'r.id', params: [] },
    before: action === 'create' ? undefined : contractChildSnapshot(table),
    after: action === 'remove' ? { removed: true } : contractChildSnapshot(table, overrides),
    metadata: { causedByOperationId: operationId },
    rowSource: { sql: `FROM ${table} r WHERE ${where}`, params },
  });
  return db.prepare(audit.sql).bind(...audit.params);
}
