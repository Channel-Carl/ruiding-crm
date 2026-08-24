import { fieldDiff } from '../../lib/field-diff';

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
      where.push('entity_type = ?');
      params.push(input.entityType);
    }
    if (input.accountId) {
      where.push('account_id = ?');
      params.push(input.accountId);
    }
    if (input.action) {
      where.push('action = ?');
      params.push(input.action);
    }
    if (input.from) {
      where.push('created_at >= ?');
      params.push(input.from);
    }
    if (input.to) {
      where.push('created_at <= ?');
      params.push(input.to);
    }
    if (input.cursorCreatedAt && input.cursorId) {
      where.push('(created_at < ? OR (created_at = ? AND id < ?))');
      params.push(input.cursorCreatedAt, input.cursorCreatedAt, input.cursorId);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = await this.db
      .prepare(
        `SELECT id, account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, created_at
         FROM audit_log ${clause}
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
      .bind(...params, input.limit + 1)
      .all<Record<string, unknown>>();
    const hasMore = rows.results.length > input.limit;
    const pageRows = hasMore ? rows.results.slice(0, input.limit) : rows.results;
    const items = pageRows.map((record) => {
      const before = record.before_json ? JSON.parse(String(record.before_json)) : null;
      const after = record.after_json ? JSON.parse(String(record.after_json)) : null;
      return {
        id: Number(record.id),
        accountId: record.account_id == null ? null : Number(record.account_id),
        action: String(record.action),
        entityType: String(record.entity_type),
        entityId: record.entity_id == null ? null : Number(record.entity_id),
        reason: record.reason == null ? null : String(record.reason),
        requestId: String(record.request_id),
        createdAt: String(record.created_at),
        diffs: fieldDiff(before, after),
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
