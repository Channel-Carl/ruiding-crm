import { auditObjectSql, auditStatement } from './audit-and-settings';
import { ASSET_AUDIT_COLUMNS } from './asset-audit';

/** Stock audit write context; the ip hash may be absent for audit-log undo flows. */
export type StockAuditContext = {
  actorAccountId: number;
  requestId: string;
  ipHash: string | null;
  now: string;
  operationId: string;
};
const STOCK_COLUMNS = {
  inventory_item: {
    id: 'id',
    brand: 'brand',
    model: 'model',
    serialNo: 'serial_no',
    productId: 'product_id',
    supplierId: 'supplier_id',
    receiptItemId: 'receipt_item_id',
    ownership: 'ownership',
    custodyStatus: 'custody_status',
    intendedUse: 'intended_use',
    qualityStatus: 'quality_status',
    inboundDate: 'inbound_date',
    inboundCostCents: 'inbound_cost_cents',
    rowVersion: 'row_version',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    archivedAt: 'archived_at',
    archivedByAccountId: 'archived_by_account_id',
  },
  inventory_batch: {
    id: 'id',
    batchNo: 'batch_no',
    productId: 'product_id',
    supplierId: 'supplier_id',
    receiptItemId: 'receipt_item_id',
    onHandQuantity: 'on_hand_quantity',
    allocatedQuantity: 'allocated_quantity',
    ownership: 'ownership',
    custodyStatus: 'custody_status',
    intendedUse: 'intended_use',
    qualityStatus: 'quality_status',
    inboundDate: 'inbound_date',
    inboundCostCents: 'inbound_cost_cents',
    rowVersion: 'row_version',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
  inventory_movement: {
    id: 'id',
    movementType: 'movement_type',
    inventoryItemId: 'inventory_item_id',
    inventoryBatchId: 'inventory_batch_id',
    quantity: 'quantity',
    fromCustodyStatus: 'from_custody_status',
    toCustodyStatus: 'to_custody_status',
    referenceType: 'reference_type',
    referenceId: 'reference_id',
    createdByAccountId: 'created_by_account_id',
    createdAt: 'created_at',
  },
  supply_allocation: {
    id: 'id',
    contractItemId: 'contract_item_id',
    allocationSourceType: 'allocation_source_type',
    inventoryItemId: 'inventory_item_id',
    inventoryBatchId: 'inventory_batch_id',
    purchaseOrderItemId: 'purchase_order_item_id',
    allocatedQuantity: 'allocated_quantity',
    status: 'status',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
  asset_inventory_item_link: {
    id: 'id',
    assetId: 'asset_id',
    inventoryItemId: 'inventory_item_id',
    isActive: 'is_active',
    linkedAt: 'linked_at',
    unlinkedAt: 'unlinked_at',
    createdAt: 'created_at',
  },
  asset: ASSET_AUDIT_COLUMNS,
  asset_history: {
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
  },
  delivery_item: {
    id: 'id',
    deliveryOrderId: 'delivery_order_id',
    contractItemId: 'contract_item_id',
    inventoryItemId: 'inventory_item_id',
    inventoryBatchId: 'inventory_batch_id',
    targetAssetId: 'target_asset_id',
    quantity: 'quantity',
    costCents: 'cost_cents',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
  delivery_receipt: {
    id: 'id',
    deliveryOrderId: 'delivery_order_id',
    receiptDate: 'receipt_date',
    recipientSignName: 'recipient_sign_name',
    notes: 'notes',
    createdByAccountId: 'created_by_account_id',
    createdAt: 'created_at',
  },
  delivery_receipt_item: {
    id: 'id',
    deliveryReceiptId: 'delivery_receipt_id',
    deliveryItemId: 'delivery_item_id',
    receivedQuantity: 'received_quantity',
    createdAt: 'created_at',
  },
  delivery_reversal: {
    id: 'id',
    deliveryOrderId: 'delivery_order_id',
    reason: 'reason',
    reversedByAccountId: 'reversed_by_account_id',
    createdAt: 'created_at',
  },
  purchase_order: {
    id: 'id',
    orderNo: 'order_no',
    status: 'status',
    orderDate: 'order_date',
    expectedDeliveryDate: 'expected_delivery_date',
    rowVersion: 'row_version',
    remark: 'remark',
    updatedAt: 'updated_at',
  },
} as const;
type StockTable = keyof typeof STOCK_COLUMNS;
export type StockAuditChanges = Record<string, { sql: string; params?: unknown[] }>;
function snapshot(table: StockTable, changes: StockAuditChanges = {}) {
  return auditObjectSql({
    ...Object.fromEntries(
      Object.entries(STOCK_COLUMNS[table]).map(([key, column]) => [key, { sql: `r.${column}` }]),
    ),
    ...changes,
  });
}
export function stockCreatedAudit(db: D1Database, context: StockAuditContext, table: StockTable) {
  const audit = auditStatement({
    accountId: context.actorAccountId,
    requestId: context.requestId,
    ipHash: context.ipHash,
    createdAt: context.now,
    action: `${table}.create`,
    entityType: table,
    entityId: { sql: 'r.id', params: [] },
    after: snapshot(table),
    metadata: { causedByOperationId: context.operationId },
    rowSource: {
      sql: `FROM ${table} r WHERE r.id=last_insert_rowid() AND changes()=1`,
      params: [],
    },
  });
  return db.prepare(audit.sql).bind(...audit.params);
}
/** Pass the same domain predicate and SQL expressions as the following UPDATE. */
export function stockUpdateAudit(
  db: D1Database,
  context: StockAuditContext,
  table: StockTable,
  where: string,
  params: unknown[],
  changes: StockAuditChanges,
) {
  const audit = auditStatement({
    accountId: context.actorAccountId,
    requestId: context.requestId,
    ipHash: context.ipHash,
    createdAt: context.now,
    action: `${table}.update`,
    entityType: table,
    entityId: { sql: 'r.id', params: [] },
    before: snapshot(table),
    after: snapshot(table, changes),
    metadata: { causedByOperationId: context.operationId },
    rowSource: { sql: `FROM ${table} r WHERE ${where}`, params },
  });
  return db.prepare(audit.sql).bind(...audit.params);
}

export function allocationTakeStatements(
  db: D1Database,
  context: StockAuditContext,
  allocationId: number,
  quantity: number,
  terminalStatus: 'consumed' | 'released',
) {
  const where = "r.id=? AND r.status='active' AND r.allocated_quantity>=?";
  const quantitySql =
    'CASE WHEN r.allocated_quantity>? THEN r.allocated_quantity-? ELSE r.allocated_quantity END';
  const statusSql = 'CASE WHEN r.allocated_quantity>? THEN r.status ELSE ? END';
  return [
    stockUpdateAudit(db, context, 'supply_allocation', where, [allocationId, quantity], {
      allocatedQuantity: { sql: quantitySql, params: [quantity, quantity] },
      status: { sql: statusSql, params: [quantity, terminalStatus] },
      updatedAt: { sql: '?', params: [context.now] },
    }),
    db
      .prepare(
        `UPDATE supply_allocation AS r SET allocated_quantity=${quantitySql},status=${statusSql},updated_at=? WHERE ${where}`,
      )
      .bind(quantity, quantity, quantity, terminalStatus, context.now, allocationId, quantity),
  ];
}
