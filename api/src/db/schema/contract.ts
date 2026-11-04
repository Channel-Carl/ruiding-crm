import { desc, sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { organizationUnit } from './organization';
import { product } from './product';
import { opportunity } from './sales-opportunity';

export const businessNumberCounter = sqliteTable(
  'business_number_counter',
  {
    documentType: text('document_type').notNull(),
    businessDate: text('business_date').notNull(),
    lastSeq: integer('last_seq').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.documentType, table.businessDate] }),
    check(
      'business_number_counter_type',
      sql`${table.documentType} IN ('contract', 'service_case')`,
    ),
    check('business_number_counter_seq_range', sql`${table.lastSeq} BETWEEN 1 AND 999`),
  ],
);

export const contract = sqliteTable(
  'contract',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    contractNo: text('contract_no').notNull(),
    title: text('title').notNull(),
    status: text('status').notNull().default('draft'),
    signDate: text('sign_date'),
    effectiveDate: text('effective_date'),
    invoiceDate: text('invoice_date'),
    invoiceType: text('invoice_type'),
    invoiceNumber: text('invoice_number'),
    amountCents: integer('amount_cents').notNull(),
    actualAmountCents: integer('actual_amount_cents').notNull().default(0),
    ownerAccountId: integer('owner_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    paymentTerms: text('payment_terms'),
    deliveryRequirement: text('delivery_requirement'),
    acceptanceRequirement: text('acceptance_requirement'),
    completionNote: text('completion_note'),
    cancelledReason: text('cancelled_reason'),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at'),
    archivedByAccountId: integer('archived_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
  },
  (table) => [
    uniqueIndex('uq_contract_no').on(table.contractNo),
    index('idx_contract_sign_date').on(desc(table.signDate), desc(table.id)),
    index('idx_contract_owner_status').on(table.ownerAccountId, table.status, desc(table.signDate)),
    index('idx_contract_active')
      .on(table.status, desc(table.signDate))
      .where(sql`${table.archivedAt} IS NULL AND ${table.status} IN ('signed','performing')`),
    check(
      'contract_status',
      sql`${table.status} IN ('draft','signed','performing','completed','cancelled')`,
    ),
    check('contract_amount_non_negative', sql`${table.amountCents} >= 0`),
    check('contract_actual_amount_non_negative', sql`${table.actualAmountCents} >= 0`),
    check('contract_row_version', sql`${table.rowVersion} >= 1`),
    check('contract_invoice_type', sql`${table.invoiceType} IN ('special','ordinary')`),
    check('contract_invoice_number_length', sql`length(${table.invoiceNumber}) <= 100`),
    check(
      'contract_status_fields',
      sql`CASE ${table.status}
        WHEN 'signed' THEN ${table.signDate} IS NOT NULL AND ${table.cancelledReason} IS NULL
        WHEN 'performing' THEN ${table.signDate} IS NOT NULL AND ${table.cancelledReason} IS NULL
        WHEN 'completed' THEN ${table.signDate} IS NOT NULL AND ${table.cancelledReason} IS NULL
        WHEN 'cancelled' THEN ${table.cancelledReason} IS NOT NULL
        ELSE 1
      END`,
    ),
  ],
);

export const contractOpportunity = sqliteTable(
  'contract_opportunity',
  {
    contractId: integer('contract_id')
      .notNull()
      .references(() => contract.id, { onDelete: 'restrict' }),
    opportunityId: integer('opportunity_id')
      .notNull()
      .references(() => opportunity.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
  },
  (table) => [
    primaryKey({ columns: [table.contractId, table.opportunityId] }),
    index('idx_contract_opp_opp').on(table.opportunityId, table.contractId),
  ],
);

export const contractParty = sqliteTable(
  'contract_party',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    contractId: integer('contract_id')
      .notNull()
      .references(() => contract.id, { onDelete: 'restrict' }),
    organizationUnitId: integer('organization_unit_id')
      .notNull()
      .references(() => organizationUnit.id, { onDelete: 'restrict' }),
    role: text('role').notNull(),
    nameSnapshot: text('name_snapshot').notNull(),
    addressSnapshot: text('address_snapshot'),
    contactSnapshot: text('contact_snapshot'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_contract_party').on(table.contractId, table.organizationUnitId, table.role),
    index('idx_contract_party_contract_role').on(table.contractId, table.role),
    index('idx_contract_party_org').on(table.organizationUnitId, table.role, table.contractId),
    check(
      'contract_party_role',
      sql`${table.role} IN ('seller','buyer','payer','invoice_party','end_user','receiver')`,
    ),
  ],
);

export const contractItem = sqliteTable(
  'contract_item',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    contractId: integer('contract_id')
      .notNull()
      .references(() => contract.id, { onDelete: 'restrict' }),
    seqNo: integer('seq_no').notNull(),
    productId: integer('product_id').references(() => product.id, { onDelete: 'restrict' }),
    brandSnapshot: text('brand_snapshot').notNull(),
    modelSnapshot: text('model_snapshot').notNull(),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    amountCents: integer('amount_cents').notNull(),
    warrantyMonths: integer('warranty_months').notNull().default(0),
    warrantyStartRule: text('warranty_start_rule').notNull().default('installation'),
    specifiedWarrantyStartDate: text('specified_warranty_start_date'),
    requiredDeliveryDate: text('required_delivery_date'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_contract_item_seq').on(table.contractId, table.seqNo),
    index('idx_contract_item_product').on(table.productId, table.contractId),
    check('contract_item_seq_positive', sql`${table.seqNo} > 0`),
    check('contract_item_quantity_positive', sql`${table.quantity} > 0`),
    check('contract_item_price_non_negative', sql`${table.unitPriceCents} >= 0`),
    check('contract_item_warranty_months_range', sql`${table.warrantyMonths} BETWEEN 0 AND 240`),
    check(
      'contract_item_warranty_rule',
      sql`${table.warrantyStartRule} IN ('delivery','installation','acceptance','specified')`,
    ),
    check(
      'contract_item_specified_date_iff_rule',
      sql`(${table.warrantyStartRule} = 'specified') = (${table.specifiedWarrantyStartDate} IS NOT NULL)`,
    ),
  ],
);

export const paymentInstallment = sqliteTable(
  'payment_installment',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    contractId: integer('contract_id')
      .notNull()
      .references(() => contract.id, { onDelete: 'restrict' }),
    seqNo: integer('seq_no').notNull(),
    name: text('name').notNull(),
    dueDate: text('due_date').notNull(),
    amountCents: integer('amount_cents').notNull(),
    conditionText: text('condition_text'),
    cancelledAt: text('cancelled_at'),
    cancelledByAccountId: integer('cancelled_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
    cancelReason: text('cancel_reason'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_payment_installment_seq').on(table.contractId, table.seqNo),
    index('idx_installment_contract').on(table.contractId, table.seqNo),
    index('idx_installment_due')
      .on(table.dueDate, table.contractId)
      .where(sql`${table.cancelledAt} IS NULL`),
    check('installment_seq_positive', sql`${table.seqNo} > 0`),
    check('installment_amount_positive', sql`${table.amountCents} > 0`),
    check('installment_row_version', sql`${table.rowVersion} >= 1`),
    check(
      'installment_cancel_group',
      sql`(${table.cancelledAt} IS NULL AND ${table.cancelledByAccountId} IS NULL AND ${table.cancelReason} IS NULL)
        OR (${table.cancelledAt} IS NOT NULL AND ${table.cancelledByAccountId} IS NOT NULL AND ${table.cancelReason} IS NOT NULL)`,
    ),
  ],
);

export const paymentReceipt = sqliteTable(
  'payment_receipt',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    paymentInstallmentId: integer('payment_installment_id')
      .notNull()
      .references(() => paymentInstallment.id, { onDelete: 'restrict' }),
    receivedDate: text('received_date').notNull(),
    amountCents: integer('amount_cents').notNull(),
    method: text('method').notNull(),
    referenceNo: text('reference_no'),
    remark: text('remark'),
    idempotencyKey: text('idempotency_key'),
    reversalOfReceiptId: integer('reversal_of_receipt_id').references(
      (): AnySQLiteColumn => paymentReceipt.id,
      { onDelete: 'restrict' },
    ),
    voidedAt: text('voided_at'),
    voidedByAccountId: integer('voided_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
    voidReason: text('void_reason'),
    createdByAccountId: integer('created_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_receipt_installment').on(table.paymentInstallmentId, table.receivedDate, table.id),
    index('idx_receipt_reversal')
      .on(table.reversalOfReceiptId)
      .where(sql`${table.reversalOfReceiptId} IS NOT NULL`),
    uniqueIndex('uq_receipt_idempotency')
      .on(table.paymentInstallmentId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    uniqueIndex('uq_receipt_active_reversal')
      .on(table.reversalOfReceiptId)
      .where(sql`${table.reversalOfReceiptId} IS NOT NULL AND ${table.voidedAt} IS NULL`),
    check('receipt_amount_positive', sql`${table.amountCents} > 0`),
    check('receipt_method', sql`${table.method} IN ('bank_transfer','cash','other')`),
    check(
      'receipt_not_self_reversal',
      sql`${table.reversalOfReceiptId} IS NULL OR ${table.reversalOfReceiptId} != ${table.id}`,
    ),
    check(
      'receipt_void_group',
      sql`(${table.voidedAt} IS NULL AND ${table.voidedByAccountId} IS NULL AND ${table.voidReason} IS NULL)
        OR (${table.voidedAt} IS NOT NULL AND ${table.voidedByAccountId} IS NOT NULL AND ${table.voidReason} IS NOT NULL)`,
    ),
  ],
);

export const contractShipment = sqliteTable(
  'contract_shipment',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    contractId: integer('contract_id')
      .notNull()
      .references(() => contract.id, { onDelete: 'restrict' }),
    trackingNo: text('tracking_no'),
    shippedAt: text('shipped_at'),
    recipientAddress: text('recipient_address'),
    recipientContact: text('recipient_contact'),
    remark: text('remark'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at'),
    archivedByAccountId: integer('archived_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
  },
  (table) => [
    index('idx_contract_shipment_contract').on(
      table.contractId,
      desc(table.shippedAt),
      desc(table.id),
    ),
    check('contract_shipment_row_version', sql`${table.rowVersion} >= 1`),
  ],
);
