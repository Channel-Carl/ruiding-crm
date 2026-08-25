export type ProcurementNeedRow = {
  id: number;
  research_project_id: number | null;
  organization_unit_id: number;
  primary_contact_id: number | null;
  title: string;
  research_purpose: string | null;
  technical_requirements: string | null;
  budget_source: string | null;
  budget_status: string;
  budget_cents: number | null;
  budget_expected_date: string | null;
  expected_purchase_date: string | null;
  procurement_method: string;
  status: string;
  fulfillment_result: string | null;
  fulfilled_date: string | null;
  current_blocker: string | null;
  owner_account_id: number;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
};

const SORT_COLUMNS: Record<string, string> = {
  updatedAt: 'updated_at',
  createdAt: 'created_at',
  title: 'title',
  status: 'status',
  budgetStatus: 'budget_status',
  expectedPurchaseDate: 'expected_purchase_date',
};

export function needSortColumn(sortKey: string | undefined): string {
  return SORT_COLUMNS[sortKey ?? ''] ?? 'updated_at';
}

export class ProcurementNeedRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<ProcurementNeedRow | null> {
    return this.db
      .prepare('SELECT * FROM procurement_need WHERE id = ?')
      .bind(id)
      .first<ProcurementNeedRow>();
  }

  async list(input: {
    q?: string;
    organizationUnitId?: number;
    ownerAccountId?: number;
    status?: string;
    topicId?: number;
    budgetStatus?: string;
    procurementMethod?: string;
    purchaseDateFrom?: string;
    purchaseDateTo?: string;
    archived?: boolean;
    sortColumn: string;
    page: number;
    pageSize: number;
  }): Promise<{ rows: ProcurementNeedRow[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (!input.archived) {
      where.push('n.archived_at IS NULL');
    }
    if (input.q) {
      where.push(
        `(n.title LIKE ? ESCAPE '\\' OR IFNULL(n.research_purpose, '') LIKE ? ESCAPE '\\' OR IFNULL(n.technical_requirements, '') LIKE ? ESCAPE '\\')`,
      );
      const like = `%${input.q}%`;
      params.push(like, like, like);
    }
    if (input.organizationUnitId) {
      where.push('n.organization_unit_id = ?');
      params.push(input.organizationUnitId);
    }
    if (input.ownerAccountId) {
      where.push('n.owner_account_id = ?');
      params.push(input.ownerAccountId);
    }
    if (input.status) {
      where.push('n.status = ?');
      params.push(input.status);
    }
    if (input.budgetStatus) {
      where.push('n.budget_status = ?');
      params.push(input.budgetStatus);
    }
    if (input.procurementMethod) {
      where.push('n.procurement_method = ?');
      params.push(input.procurementMethod);
    }
    if (input.purchaseDateFrom) {
      where.push('n.expected_purchase_date >= ?');
      params.push(input.purchaseDateFrom);
    }
    if (input.purchaseDateTo) {
      where.push('n.expected_purchase_date <= ?');
      params.push(input.purchaseDateTo);
    }
    if (input.topicId) {
      where.push(
        'EXISTS (SELECT 1 FROM procurement_need_topic t WHERE t.procurement_need_id = n.id AND t.research_topic_id = ?)',
      );
      params.push(input.topicId);
    }
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM procurement_need n ${whereClause}`)
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT n.* FROM procurement_need n ${whereClause}
         ORDER BY n.${input.sortColumn} DESC, n.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<ProcurementNeedRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
  }

  topicIds(needId: number): Promise<number[]> {
    return this.db
      .prepare(
        'SELECT research_topic_id FROM procurement_need_topic WHERE procurement_need_id = ? ORDER BY research_topic_id',
      )
      .bind(needId)
      .all<{ research_topic_id: number }>()
      .then((result) => result.results.map((row) => row.research_topic_id));
  }

  countOpportunities(needId: number, onlyOpen: boolean): Promise<number> {
    const filter = onlyOpen ? "AND status IN ('open', 'on_hold')" : '';
    return this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM opportunity WHERE procurement_need_id = ? AND archived_at IS NULL ${filter}`,
      )
      .bind(needId)
      .first<{ count: number }>()
      .then((row) => row?.count ?? 0);
  }

  countActivities(needId: number): Promise<number> {
    return this.db
      .prepare(
        'SELECT COUNT(*) AS count FROM activity WHERE procurement_need_id = ? AND archived_at IS NULL',
      )
      .bind(needId)
      .first<{ count: number }>()
      .then((row) => row?.count ?? 0);
  }

  /** Returns true when the contact has a current affiliation inside the org subtree rooted at orgId. */
  async contactHasAffiliationInTree(contactId: number, orgId: number): Promise<boolean> {
    const row = await this.db
      .prepare(
        `WITH RECURSIVE tree(id) AS (
           SELECT id FROM organization_unit WHERE id = ?
           UNION ALL
           SELECT o.id FROM organization_unit o JOIN tree t ON o.parent_id = t.id
         )
         SELECT COUNT(*) AS count
         FROM contact_affiliation ca
         WHERE ca.contact_id = ? AND ca.end_date IS NULL AND ca.organization_unit_id IN (SELECT id FROM tree)`,
      )
      .bind(orgId, contactId)
      .first<{ count: number }>();
    return (row?.count ?? 0) > 0;
  }

  /** True when candidateOrg equals rootOrg or lies inside its subtree. */
  async isSameOrDescendant(rootOrgId: number, candidateOrgId: number): Promise<boolean> {
    if (rootOrgId === candidateOrgId) {
      return true;
    }
    const row = await this.db
      .prepare(
        `WITH RECURSIVE tree(id) AS (
           SELECT id FROM organization_unit WHERE id = ?
           UNION ALL
           SELECT o.id FROM organization_unit o JOIN tree t ON o.parent_id = t.id
         )
         SELECT 1 AS hit FROM tree WHERE id = ?`,
      )
      .bind(rootOrgId, candidateOrgId)
      .first<{ hit: number }>();
    return row !== null;
  }
}
