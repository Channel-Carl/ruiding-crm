import type { JobRunStatus } from '@ruiding/shared';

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
  constructor(private readonly db: D1Database) {}

  /**
   * Attempt to claim a job slot for this scheduled time.
   * Returns the new job id, or null when (job_name, scheduled_for) already exists.
   */
  async tryStart(jobName: string, scheduledFor: string, startedAt: string): Promise<number | null> {
    try {
      const result = await this.db
        .prepare(
          `INSERT INTO job_run (job_name, scheduled_for, status, started_at)
           VALUES (?, ?, 'running', ?)`,
        )
        .bind(jobName, scheduledFor, startedAt)
        .run();
      if ((result.meta?.changes ?? 0) === 0) {
        return null;
      }
      return Number(result.meta.last_row_id);
    } catch {
      return null;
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
    await this.db
      .prepare(
        `UPDATE job_run SET
           status = ?,
           processed_count = ?,
           created_count = ?,
           resolved_count = ?,
           failed_count = ?,
           error_summary = ?,
           finished_at = ?
         WHERE id = ?`,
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
      )
      .run();
  }

  listRecent(limit: number): Promise<JobRunRow[]> {
    return this.db
      .prepare(
        `SELECT * FROM job_run ORDER BY started_at DESC, id DESC LIMIT ?`,
      )
      .bind(limit)
      .all<JobRunRow>()
      .then((result) => result.results);
  }
}
