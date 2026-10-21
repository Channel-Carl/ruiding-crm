import { AppError } from '../../lib/errors';
import {
  auditTraceSchema,
  type AuditLogDetail,
  type AuditRelatedLogs,
  NOISE_AUDIT_FIELDS,
} from '@ruiding/shared';
import { fieldDiff } from '../../lib/field-diff';
import { sanitizeAuditValue } from '../../lib/audit-sanitize';
import { ContractUndoRepository } from '../../db/repositories/contract-undo.repository';
import { PaymentUndoRepository } from '../../db/repositories/payment-undo.repository';
import { DeliveryUndoRepository } from '../../db/repositories/delivery-undo.repository';
import { GoodsReceiptUndoRepository } from '../../db/repositories/procurement-undo.repository';

function extractEntityTitle(
  entityType: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): string | null {
  const source = after || before;
  if (!source || typeof source !== 'object') return null;

  switch (entityType) {
    case 'contract': {
      const code =
        source.contractNo ??
        source.contract_no ??
        source.contractCode ??
        source.contract_code ??
        source.code;
      const title = source.title;
      if (code && title) return `${code} (${title})`;
      if (code) return String(code);
      if (title) return String(title);
      break;
    }
    case 'organization_unit':
    case 'organization':
      if (source.name) return String(source.name);
      break;
    case 'contact':
      if (source.name) return String(source.name);
      break;
    case 'opportunity':
      if (source.title) return String(source.title);
      break;
    case 'asset': {
      const sn = source.serialNo ?? source.serial_no;
      const model = source.model;
      if (sn && model) return `${model} (${sn})`;
      if (sn) return String(sn);
      if (model) return String(model);
      break;
    }
    case 'service_case': {
      const caseNo = source.caseNo ?? source.case_no;
      const title = source.title;
      if (caseNo && title) return `${caseNo} (${title})`;
      if (caseNo) return String(caseNo);
      if (title) return String(title);
      break;
    }
    case 'purchase_order': {
      const orderNo = source.orderNo ?? source.order_no ?? source.resultNo ?? source.result_no;
      if (orderNo) return String(orderNo);
      break;
    }
    case 'goods_receipt': {
      const resultNo = source.resultNo ?? source.result_no ?? source.orderNo ?? source.order_no;
      if (resultNo) return String(resultNo);
      break;
    }
    case 'monthly_operating_expense': {
      const m = source.month ?? source.expense_month ?? source.expenseMonth;
      if (m) return `${m} 经营支出`;
      break;
    }
    case 'supplier':
      if (source.name) return String(source.name);
      break;
    case 'product': {
      const name = source.name;
      const model = source.model;
      if (name && model) return `${name} (${model})`;
      if (name) return String(name);
      if (model) return String(model);
      break;
    }
    case 'account': {
      const name = source.displayName ?? source.display_name;
      if (name) return String(name);
      if (source.username) return String(source.username);
      break;
    }
    case 'delivery_order': {
      const orderNo = source.deliveryNo ?? source.delivery_no ?? source.orderNo ?? source.order_no;
      if (orderNo) return String(orderNo);
      break;
    }
    case 'task':
      if (source.title) return String(source.title);
      break;
    case 'activity':
      if (source.subject) return String(source.subject);
      break;
    case 'inventory_item': {
      const sn = source.serialNo ?? source.serial_no;
      if (sn) return String(sn);
      break;
    }
    case 'inventory_batch': {
      const bn = source.batchNo ?? source.batch_no;
      if (bn) return `批次 ${bn}`;
      break;
    }
    case 'contract_item': {
      const model = source.model ?? source.brand ?? source.title;
      if (model) return String(model);
      break;
    }
    default:
      break;
  }

  const candidates = [
    source.contract_code,
    source.order_no,
    source.case_no,
    source.serial_no,
    source.title,
    source.name,
    source.subject,
    source.code,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return null;
}

function toPublicAudit(record: Record<string, unknown>) {
  const before = sanitizeAuditValue(
    record.before_json ? JSON.parse(String(record.before_json)) : null,
  ) as Record<string, unknown> | null;
  const after = sanitizeAuditValue(
    record.after_json ? JSON.parse(String(record.after_json)) : null,
  ) as Record<string, unknown> | null;
  const allDiffs = fieldDiff(before, after);
  const cleanDiffs = allDiffs.filter(
    (diff) => !diff.field.split('.').some((part) => NOISE_AUDIT_FIELDS.has(part)),
  );
  const entityTitle = extractEntityTitle(String(record.entity_type), before, after);

  return {
    id: Number(record.id),
    accountId: record.account_id == null ? null : Number(record.account_id),
    accountDisplayName: record.account_display_name ? String(record.account_display_name) : null,
    accountUsername: record.account_username ? String(record.account_username) : null,
    action: String(record.action),
    entityType: String(record.entity_type),
    entityId: record.entity_id == null ? null : Number(record.entity_id),
    entityTitle,
    reason: record.reason == null ? null : String(record.reason),
    requestId: String(record.request_id),
    createdAt: String(record.created_at),
    diffs: cleanDiffs,
  };
}

export class AuditService {
  constructor(private readonly db: D1Database) {}

  private async withUndo<T extends ReturnType<typeof toPublicAudit>>(items: T[]) {
    const contracts = items.filter(
      (row) =>
        row.entityType === 'contract' &&
        ['contract.complete', 'contract.complete_override'].includes(row.action),
    );
    const payments = items.filter(
      (row) => row.entityType === 'payment_receipt' && row.action === 'payment_receipt.create',
    );
    const deliveries = items.filter(
      (row) => row.entityType === 'delivery_order' && row.action === 'delivery_order.created',
    );
    const receipts = items.filter(
      (row) => row.entityType === 'goods_receipt' && row.action === 'goods_receipt.confirm',
    );
    const candidates = [...contracts, ...payments, ...deliveries, ...receipts];
    const [contractProcessed, paymentProcessed, deliveryProcessed, receiptProcessed] =
      await Promise.all([
        new ContractUndoRepository(this.db).processed(contracts.map((row) => row.id)),
        new PaymentUndoRepository(this.db).processed(payments.map((row) => row.id)),
        new DeliveryUndoRepository(this.db).processed(deliveries.map((row) => row.id)),
        new GoodsReceiptUndoRepository(this.db).processed(receipts.map((row) => row.id)),
      ]);
    const processed = new Map([
      ...contractProcessed,
      ...paymentProcessed,
      ...deliveryProcessed,
      ...receiptProcessed,
    ]);
    return items.map((row) =>
      candidates.includes(row)
        ? {
            ...row,
            undo: {
              status: processed.has(row.id) ? ('processed' as const) : ('available' as const),
              auditLogId: processed.get(row.id) ?? null,
            },
          }
        : row,
    );
  }

  private async record(id: number) {
    if (!Number.isSafeInteger(id) || id <= 0)
      throw new AppError('VALIDATION_ERROR', '操作记录编号无效');
    const row = await this.db
      .prepare(
        `SELECT audit_log.*,account.display_name AS account_display_name,account.username AS account_username FROM audit_log LEFT JOIN account ON account.id=audit_log.account_id WHERE audit_log.id=?`,
      )
      .bind(id)
      .first<Record<string, unknown>>();
    if (!row) throw new AppError('NOT_FOUND', '找不到这条操作记录');
    return row;
  }

  async detail(id: number): Promise<AuditLogDetail> {
    const row = await this.record(id);
    const before = sanitizeAuditValue(row.before_json ? JSON.parse(String(row.before_json)) : null);
    const after = sanitizeAuditValue(row.after_json ? JSON.parse(String(row.after_json)) : null);
    const metadata =
      after && typeof after === 'object' && !Array.isArray(after)
        ? (after as Record<string, unknown>)._audit
        : undefined;
    const trace = metadata ? auditTraceSchema.parse(metadata) : null;
    const business = (value: unknown) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const { _audit, ...fields } = value as Record<string, unknown>;
        return fields;
      }
      return value;
    };
    return {
      ...(await this.withUndo([toPublicAudit(row)]))[0]!,
      trace,
      snapshots: { before: business(before), after: business(after) },
    };
  }

  async related(
    id: number,
    input: { kind: 'operation' | 'entity'; beforeId?: number; limit: number },
  ): Promise<AuditRelatedLogs> {
    const source = await this.detail(id);
    const where = ['audit_log.id!=?'];
    const params: unknown[] = [id];
    if (input.kind === 'entity') {
      if (source.entityId === null) {
        const keys: Record<string, readonly string[]> = {
          contract_opportunity: ['contractId', 'opportunityId'],
          service_case_asset: ['serviceCaseId', 'assetId'],
          opportunity_stakeholder: ['opportunityId', 'contactId', 'role'],
          contact_topic: ['contactId', 'researchTopicId'],
          organization_topic: ['organizationUnitId', 'researchTopicId'],
        };
        const fields = keys[source.entityType];
        if (!fields) return { items: [], page: { nextBeforeId: null, limit: input.limit } };
        const before = source.snapshots.before as Record<string, unknown> | null;
        const after = source.snapshots.after as Record<string, unknown> | null;
        const identity = fields.every((field) => after && after[field] !== undefined)
          ? after
          : before;
        if (
          !identity ||
          fields.some((field) => !['string', 'number'].includes(typeof identity[field]))
        )
          throw new AppError('INTERNAL_ERROR', '关联记录缺少完整身份');
        where.push(
          `audit_log.entity_type=? AND audit_log.entity_id IS NULL AND (( ${fields.map((field) => `json_extract(audit_log.after_json,'$.${field}')=?`).join(' AND ')} ) OR ( ${fields.map((field) => `json_extract(audit_log.before_json,'$.${field}')=?`).join(' AND ')} ))`,
        );
        params.push(
          source.entityType,
          ...fields.map((field) => identity[field]),
          ...fields.map((field) => identity[field]),
        );
      } else {
        where.push('audit_log.entity_type=? AND audit_log.entity_id=?');
        params.push(source.entityType, source.entityId);
      }
    } else {
      const alternatives = ['audit_log.id=?'];
      const relatedParams: unknown[] = [source.trace?.sourceAuditLogId ?? -1];
      if (source.trace) {
        where.push(
          "json_valid(audit_log.after_json) AND json_extract(audit_log.after_json,'$._audit.schemaVersion')=1",
        );
        for (const operationId of new Set(
          [
            source.trace.operationId,
            source.trace.causedByOperationId,
            source.trace.sourceOperationId,
          ].filter((value): value is string => !!value),
        )) {
          alternatives.push("json_extract(audit_log.after_json,'$._audit.operationId')=?");
          relatedParams.push(operationId);
        }
        alternatives.push(
          "json_extract(audit_log.after_json,'$._audit.causedByOperationId')=?",
          "json_extract(audit_log.after_json,'$._audit.sourceOperationId')=?",
        );
        relatedParams.push(source.trace.operationId, source.trace.operationId);
      }
      alternatives.push(
        "(json_valid(audit_log.after_json) AND json_extract(audit_log.after_json,'$._audit.sourceAuditLogId')=?)",
      );
      relatedParams.push(id);
      where.push(`(${alternatives.join(' OR ')})`);
      params.push(...relatedParams);
    }
    if (input.beforeId) {
      where.push('audit_log.id<?');
      params.push(input.beforeId);
    }
    const result = await this.db
      .prepare(
        `SELECT audit_log.*,account.display_name AS account_display_name,account.username AS account_username FROM audit_log LEFT JOIN account ON account.id=audit_log.account_id WHERE ${where.join(' AND ')} ORDER BY audit_log.id DESC LIMIT ?`,
      )
      .bind(...params, input.limit + 1)
      .all<Record<string, unknown>>();
    const hasMore = result.results.length > input.limit;
    const items = await this.withUndo(result.results.slice(0, input.limit).map(toPublicAudit));
    return { items, page: { nextBeforeId: hasMore ? items.at(-1)!.id : null, limit: input.limit } };
  }

  async list(input: {
    entityType?: string;
    entityId?: number;
    accountId?: number;
    action?: string;
    from?: string;
    to?: string;
    cursorCreatedAt?: string;
    cursorId?: number;
    limit: number;
  }) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (input.entityType) {
      where.push('audit_log.entity_type = ?');
      params.push(input.entityType);
    }
    if (input.entityId !== undefined) {
      where.push('audit_log.entity_id = ?');
      params.push(input.entityId);
    }
    if (input.accountId) {
      where.push('audit_log.account_id = ?');
      params.push(input.accountId);
    }
    if (input.action) {
      where.push('audit_log.action = ?');
      params.push(input.action);
    }
    if (input.from) {
      where.push('audit_log.created_at >= ?');
      params.push(input.from);
    }
    if (input.to) {
      where.push('audit_log.created_at <= ?');
      params.push(input.to);
    }
    if (input.cursorCreatedAt && input.cursorId) {
      where.push('(audit_log.created_at < ? OR (audit_log.created_at = ? AND audit_log.id < ?))');
      params.push(input.cursorCreatedAt, input.cursorCreatedAt, input.cursorId);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = await this.db
      .prepare(
        `SELECT
           audit_log.id,
           audit_log.account_id,
           account.display_name AS account_display_name,
           account.username AS account_username,
           audit_log.action,
           audit_log.entity_type,
           audit_log.entity_id,
           audit_log.before_json,
           audit_log.after_json,
           audit_log.reason,
           audit_log.request_id,
           audit_log.created_at
         FROM audit_log
         LEFT JOIN account ON audit_log.account_id = account.id
         ${clause}
         ORDER BY audit_log.created_at DESC, audit_log.id DESC
         LIMIT ?`,
      )
      .bind(...params, input.limit + 1)
      .all<Record<string, unknown>>();
    const hasMore = rows.results.length > input.limit;
    const pageRows = hasMore ? rows.results.slice(0, input.limit) : rows.results;
    const items = await this.withUndo(pageRows.map(toPublicAudit));
    const last = items.at(-1);
    return {
      items,
      page: {
        nextCursor: hasMore && last ? `${last.createdAt}\t${last.id}` : null,
        limit: input.limit,
      },
    };
  }
}
