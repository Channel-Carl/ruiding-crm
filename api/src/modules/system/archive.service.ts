import type { ArchiveCenterListQuery } from '@ruiding/shared';
import { escapeLike } from '../../lib/query';
import { ArchiveRepository } from '../../db/repositories/archive.repository';

export class ArchiveService {
  constructor(private readonly db: D1Database) {}

  async list(query: ArchiveCenterListQuery) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const result = await new ArchiveRepository(this.db).list({
      type: query.type,
      q: query.q ? escapeLike(query.q) : undefined,
      page,
      pageSize,
    });
    return {
      items: result.rows.map((row) => ({
        entityType: row.entity_type,
        entityId: row.entity_id,
        title: row.title,
        subtitle: row.subtitle,
        archivedAt: row.archived_at,
        archivedByAccountId: row.archived_by_account_id,
        archivedByName: row.archived_by_name,
      })),
      page: { page, pageSize, total: result.total },
    };
  }
}
