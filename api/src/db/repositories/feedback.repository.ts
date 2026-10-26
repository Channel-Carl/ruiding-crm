import type {
  FeedbackListQuery,
  FeedbackSummary,
  PatchFeedbackRequest,
  CreateFeedbackRequest,
} from '@ruiding/shared';
import {
  auditStatement,
  guardedAuditStatement,
  type AuditSource,
} from '../transaction/audit-and-settings';
import { runGuardedBatch } from '../transaction/guarded-batch';

export type FeedbackAccount = { id: number; isAdmin: number };
export type FeedbackRow = FeedbackSummary & {
  description: string;
  adminReply: string | null;
  handledByAccountId: number | null;
  handledAt: string | null;
  breadcrumbsJson: string | null;
  diagnosticsClearedAt: string | null;
  clientBuildId: string;
  serverBuildId: string;
  requestDigest: string;
};
const SUMMARY = `f.id, f.account_id AS accountId, a.display_name AS authorName, f.type, f.title, f.status,
  substr(f.admin_reply,1,160) AS replySummary, f.row_version AS rowVersion, f.created_at AS createdAt, f.updated_at AS updatedAt`;
const DETAIL = `${SUMMARY}, f.description, f.admin_reply AS adminReply, f.handled_by_account_id AS handledByAccountId,
  f.handled_at AS handledAt, f.breadcrumbs_json AS breadcrumbsJson, f.diagnostics_cleared_at AS diagnosticsClearedAt,
  f.client_build_id AS clientBuildId, f.server_build_id AS serverBuildId, f.request_digest AS requestDigest`;
const FROM = 'FROM system_feedback f JOIN account a ON a.id=f.account_id';
function scope(account: FeedbackAccount) {
  return account.isAdmin === 1
    ? { sql: '1=1', params: [] as number[] }
    : { sql: 'f.account_id=?', params: [account.id] };
}
export class FeedbackRepository {
  constructor(private db: D1Database) {}
  async list(account: FeedbackAccount, query: FeedbackListQuery) {
    const range = scope(account);
    const conditions = [range.sql];
    const params: unknown[] = [...range.params];
    if (query.accountId) {
      conditions.push('f.account_id=?');
      params.push(query.accountId);
    }
    if (query.status) {
      conditions.push('f.status=?');
      params.push(query.status);
    }
    if (query.type) {
      conditions.push('f.type=?');
      params.push(query.type);
    }
    const where = `${FROM} WHERE ${conditions.join(' AND ')}`;
    const [rows, count] = await this.db.batch([
      this.db
        .prepare(`SELECT ${SUMMARY} ${where} ORDER BY f.created_at DESC,f.id DESC LIMIT ? OFFSET ?`)
        .bind(...params, query.pageSize, (query.page - 1) * query.pageSize),
      this.db.prepare(`SELECT COUNT(*) AS total ${where}`).bind(...params),
    ]);
    return {
      items: rows!.results as unknown as FeedbackSummary[],
      total: Number((count!.results[0] as { total: number }).total),
      page: query.page,
      pageSize: query.pageSize,
    };
  }
  find(account: FeedbackAccount, id: number) {
    const range = scope(account);
    return this.db
      .prepare(`SELECT ${DETAIL} ${FROM} WHERE f.id=? AND ${range.sql}`)
      .bind(id, ...range.params)
      .first<FeedbackRow>();
  }
  findRequest(accountId: number, requestId: string) {
    return this.db
      .prepare(`SELECT ${DETAIL} ${FROM} WHERE f.account_id=? AND f.client_request_id=?`)
      .bind(accountId, requestId)
      .first<FeedbackRow>();
  }
  async create(
    accountId: number,
    body: CreateFeedbackRequest,
    digest: string,
    build: string,
    source: AuditSource,
  ) {
    const audit = auditStatement({
      ...source,
      action: 'system_feedback.create',
      entityType: 'system_feedback',
      entityId: {
        sql: '(SELECT id FROM system_feedback WHERE account_id=? AND client_request_id=?)',
        params: [accountId, body.clientRequestId],
      },
      after: { type: body.type, status: 'pending', rowVersion: 1 },
    });
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO system_feedback(account_id,client_request_id,request_digest,type,title,description,breadcrumbs_json,client_build_id,server_build_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          accountId,
          body.clientRequestId,
          digest,
          body.type,
          body.title,
          body.description,
          body.diagnostics ? JSON.stringify(body.diagnostics) : null,
          body.clientBuildId,
          build,
          source.createdAt,
          source.createdAt,
        ),
      this.db.prepare(audit.sql).bind(...audit.params),
    ]);
  }
  async patch(id: number, current: FeedbackRow, body: PatchFeedbackRequest, source: AuditSource) {
    const audit = guardedAuditStatement({
      ...source,
      action: 'system_feedback.handle',
      entityType: 'system_feedback',
      entityId: id,
      before: { status: current.status, rowVersion: current.rowVersion },
      after: {
        status: body.status,
        rowVersion: body.rowVersion + 1,
        handledByAccountId: source.accountId,
      },
      guards: [{ table: 'system_feedback', id, expectedRowVersion: body.rowVersion }],
    });
    await runGuardedBatch(this.db, [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(
          `UPDATE system_feedback SET status=?,admin_reply=?,handled_by_account_id=?,handled_at=?,updated_at=?,row_version=row_version+1 WHERE id=? AND row_version=?`,
        )
        .bind(
          body.status,
          body.adminReply || null,
          source.accountId,
          source.createdAt,
          source.createdAt,
          id,
          body.rowVersion,
        ),
    ]);
  }
  async stats() {
    const row = await this.db
      .prepare("SELECT COUNT(*) AS pendingCount FROM system_feedback WHERE status='pending'")
      .first<{ pendingCount: number }>();
    return { pendingCount: row!.pendingCount };
  }
  async clearExpiredDiagnostics(cutoff: string, now: string, limit = 200) {
    const result = await this.db
      .prepare(
        `UPDATE system_feedback SET breadcrumbs_json=NULL,diagnostics_cleared_at=? WHERE id IN
      (SELECT id FROM system_feedback WHERE breadcrumbs_json IS NOT NULL AND created_at < ? ORDER BY id LIMIT ?)`,
      )
      .bind(now, cutoff, limit)
      .run();
    return result.meta.changes;
  }
}
