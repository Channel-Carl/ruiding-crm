export type ResearchProjectRow = {
  id: number;
  organization_unit_id: number;
  leader_contact_id: number | null;
  name: string;
  project_type: string;
  funding_source: string | null;
  project_code: string | null;
  status: string;
  budget_cents: number | null;
  start_date: string | null;
  end_date: string | null;
  owner_account_id: number;
  description: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
};

const SORT_COLUMNS: Record<string, string> = {
  updatedAt: 'updated_at',
  createdAt: 'created_at',
  name: 'name',
  status: 'status',
  startDate: 'start_date',
};

export function projectSortColumn(sortKey: string | undefined): string {
  return SORT_COLUMNS[sortKey ?? ''] ?? 'updated_at';
}

export class ResearchProjectRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<ResearchProjectRow | null> {
    return this.db
      .prepare('SELECT * FROM research_project WHERE id = ?')
      .bind(id)
      .first<ResearchProjectRow>();
  }

  async list(input: {
    q?: string;
    organizationUnitId?: number;
    ownerAccountId?: number;
    status?: string;
    topicId?: number;
    archived?: boolean;
    sortColumn: string;
    page: number;
    pageSize: number;
  }): Promise<{ rows: ResearchProjectRow[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (!input.archived) {
      where.push('p.archived_at IS NULL');
    }
    if (input.q) {
      where.push('(p.name LIKE ? ESCAPE \'\\\' OR IFNULL(p.project_code, \'\') LIKE ? ESCAPE \'\\\' OR IFNULL(p.funding_source, \'\') LIKE ? ESCAPE \'\\\')');
      const like = `%${input.q}%`;
      params.push(like, like, like);
    }
    if (input.organizationUnitId) {
      where.push('p.organization_unit_id = ?');
      params.push(input.organizationUnitId);
    }
    if (input.ownerAccountId) {
      where.push('p.owner_account_id = ?');
      params.push(input.ownerAccountId);
    }
    if (input.status) {
      where.push('p.status = ?');
      params.push(input.status);
    }
    if (input.topicId) {
      where.push(
        'EXISTS (SELECT 1 FROM research_project_topic t WHERE t.research_project_id = p.id AND t.research_topic_id = ?)',
      );
      params.push(input.topicId);
    }
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM research_project p ${whereClause}`)
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT p.* FROM research_project p ${whereClause}
         ORDER BY p.${input.sortColumn} DESC, p.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<ResearchProjectRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
  }

  topicIds(projectId: number): Promise<number[]> {
    return this.db
      .prepare(
        'SELECT research_topic_id FROM research_project_topic WHERE research_project_id = ? ORDER BY research_topic_id',
      )
      .bind(projectId)
      .all<{ research_topic_id: number }>()
      .then((result) => result.results.map((row) => row.research_topic_id));
  }

  countNeeds(projectId: number, onlyUnarchived: boolean): Promise<number> {
    const filter = onlyUnarchived ? 'AND archived_at IS NULL' : '';
    return this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM procurement_need WHERE research_project_id = ? ${filter}`,
      )
      .bind(projectId)
      .first<{ count: number }>()
      .then((row) => row?.count ?? 0);
  }

  async activeNeedCount(projectId: number): Promise<number> {
    return this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM procurement_need
         WHERE research_project_id = ? AND archived_at IS NULL AND status != 'cancelled'`,
      )
      .bind(projectId)
      .first<{ count: number }>()
      .then((row) => row?.count ?? 0);
  }
}
