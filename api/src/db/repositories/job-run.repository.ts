import {
  auditStatement,
  auditObjectSql,
  guardedAuditStatement,
  requireAuditSource,
  type AuditSource,
} from '../transaction/audit-and-settings';

function jobSnapshot(overrides: Record<string, { sql: string; params?: unknown[] }> = {}) {
  return auditObjectSql({
    ...Object.fromEntries(
      Object.entries({
        id: 'id',
        jobName: 'job_name',
        scheduledFor: 'scheduled_for',
        status: 'status',
        processedCount: 'processed_count',
        createdCount: 'created_count',
        resolvedCount: 'resolved_count',
        failedCount: 'failed_count',
        startedAt: 'started_at',
        finishedAt: 'finished_at',
      }).map(([key, column]) => [key, { sql: `job_run.${column}` }]),
    ),
    ...overrides,
  });
}

import type { JobRunStatus } from '@ruiding/shared';
import { isUniqueConstraintFailure } from '../transaction/guarded-batch';
import { AppError } from '../../lib/errors';

export type JobRunRow = {
  id: number;
  job_name: string;
  scheduled_for: string;
  status: string;
  processed_count: number;
  created_count: number;
  resolved_count: number;
  failed_count: number;
  error_summary: string | null;
  started_at: string;
  finished_at: string | null;
};

export class JobRunRepository {
  constructor(
    private readonly db: D1Database,
    private readonly source?: AuditSource,
  ) {}

  /**
   * Attempt to claim a job slot for this scheduled time.
   * Returns the new job id, or null when (job_name, scheduled_for) already exists.
   */
  async tryStart(jobName: string, scheduledFor: string, startedAt: string): Promise<number | null> {
    const source = requireAuditSource(this.source);
    try {
      const insert = this.db
        .prepare(
          `INSERT INTO job_run (job_name, scheduled_for, status, started_at)
           VALUES (?, ?, 'running', ?)`,
        )
        .bind(jobName, scheduledFor, startedAt);
      const audit = auditStatement({
        ...source,
        createdAt: startedAt,
        action: 'job_run.start',
        entityType: 'job_run',
        entityId: { sql: 'job_run.id', params: [] },
        after: jobSnapshot(),
        rowSource: {
          sql: 'FROM job_run WHERE id = last_insert_rowid() AND changes() = 1',
          params: [],
        },
      });
      const results = await this.db.batch([
        insert,
        this.db.prepare(audit.sql).bind(...audit.params),
      ]);
      const result = results[0]!;
      const id = Number(result.meta.last_row_id);
      if (result.meta.changes !== 1 || !Number.isSafeInteger(id) || id <= 0) {
        throw new AppError('INTERNAL_ERROR', '任务运行记录创建失败');
      }
      return id;
    } catch (error) {
      if (isUniqueConstraintFailure(error, /job_run\.job_name, job_run\.scheduled_for/i))
        return null;
      throw error;
    }
  }

  async finish(input: {
    id: number;
    status: JobRunStatus;
    processedCount: number;
    createdCount: number;
    resolvedCount: number;
    failedCount: number;
    errorSummary: string | null;
    finishedAt: string;
  }): Promise<void> {
    const source = requireAuditSource(this.source);
    const audit = guardedAuditStatement({
      ...source,
      createdAt: input.finishedAt,
      action: 'job_run.finish',
      entityType: 'job_run',
      entityId: input.id,
      guards: [],
      requireCondition: { sql: "job_run.status = 'running'", params: [] },
      before: jobSnapshot(),
      after: jobSnapshot({
        status: { sql: '?', params: [input.status] },
        processedCount: { sql: '?', params: [input.processedCount] },
        createdCount: { sql: '?', params: [input.createdCount] },
        resolvedCount: { sql: '?', params: [input.resolvedCount] },
        failedCount: { sql: '?', params: [input.failedCount] },
        finishedAt: { sql: '?', params: [input.finishedAt] },
      }),
      metadata: {
        operationId: crypto.randomUUID(),
        causedByOperationId: source.metadata?.operationId,
        jobRunId: input.id,
        actor:
          source.accountId === null
            ? { kind: 'system', jobRunId: input.id }
            : { kind: 'account', accountId: source.accountId },
        outcome: input.status === 'success' ? 'success' : 'failed',
      },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN job_run ON job_run.id = ?',
        params: [input.id],
      },
    });
    const update = this.db
      .prepare(
        `UPDATE job_run SET
           status = ?,
           processed_count = ?,
           created_count = ?,
           resolved_count = ?,
           failed_count = ?,
           error_summary = ?,
           finished_at = ?
         WHERE id = ? AND status = 'running'`,
      )
      .bind(
        input.status,
        input.processedCount,
        input.createdCount,
        input.resolvedCount,
        input.failedCount,
        input.errorSummary,
        input.finishedAt,
        input.id,
      );

    await this.db.batch([this.db.prepare(audit.sql).bind(...audit.params), update]);
  }

  listRecent(limit: number): Promise<JobRunRow[]> {
    return this.db
      .prepare(`SELECT * FROM job_run ORDER BY started_at DESC, id DESC LIMIT ?`)
      .bind(limit)
      .all<JobRunRow>()
      .then((result) => result.results);
  }
}
