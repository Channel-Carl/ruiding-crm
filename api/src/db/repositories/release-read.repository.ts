import { auditStatement, type AuditSource } from '../transaction/audit-and-settings';

export class ReleaseReadRepository {
  constructor(private db: D1Database) {}
  async ids(accountId: number) {
    const rows = await this.db
      .prepare('SELECT release_id FROM system_release_read WHERE account_id=?')
      .bind(accountId)
      .all<{ release_id: string }>();
    return new Set(rows.results.map((row) => row.release_id));
  }
  async mark(accountId: number, releaseIds: string[], source: AuditSource) {
    const statements = releaseIds.flatMap((releaseId) => {
      const audit = auditStatement({
        ...source,
        accountId,
        action: 'system_release.read',
        entityType: 'system_release',
        entityId: null,
        after: { releaseId },
        rowSource: {
          sql: 'WHERE NOT EXISTS (SELECT 1 FROM system_release_read WHERE account_id=? AND release_id=?)',
          params: [accountId, releaseId],
        },
      });
      return [
        this.db.prepare(audit.sql).bind(...audit.params),
        this.db
          .prepare(
            'INSERT INTO system_release_read(account_id,release_id,read_at) VALUES(?,?,?) ON CONFLICT(account_id,release_id) DO NOTHING',
          )
          .bind(accountId, releaseId, source.createdAt),
      ];
    });
    await this.db.batch(statements);
  }
}
