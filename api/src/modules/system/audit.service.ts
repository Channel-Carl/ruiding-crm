import { NOISE_AUDIT_FIELDS } from '@ruiding/shared';
import { fieldDiff } from '../../lib/field-diff';

function extractEntityTitle(
  entityType: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): string | null {
  const source = after || before;
  if (!source || typeof source !== 'object') return null;

  switch (entityType) {
    case 'contract': {
      const code = source.contractNo ?? source.contract_no ?? source.contractCode ?? source.contract_code ?? source.code;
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

export class AuditService {
  constructor(private readonly db: D1Database) {}

  async list(input: {
    entityType?: string;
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
    const items = pageRows.map((record) => {
      const before = record.before_json ? JSON.parse(String(record.before_json)) : null;
      const after = record.after_json ? JSON.parse(String(record.after_json)) : null;
      const allDiffs = fieldDiff(before, after);
      const cleanDiffs = allDiffs.filter((d) => !NOISE_AUDIT_FIELDS.has(d.field));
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
    });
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
