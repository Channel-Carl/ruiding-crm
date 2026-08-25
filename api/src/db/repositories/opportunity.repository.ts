import type { OpportunityHealth, OpportunityParameterInfluence, OpportunityStage, OpportunityOutcome } from '@ruiding/shared';

export type OpportunityRow = {
  id: number;
  previous_opportunity_id: number | null;
  procurement_need_id: number | null;
  organization_unit_id: number;
  title: string;
  owner_account_id: number;
  status: string;
  stage: string;
  amount_cents: number;
  amount_override_reason: string | null;
  expected_close_date: string | null;
  win_probability: number;
  probability_override_reason: string | null;
  parameter_influence: string;
  current_blocker: string | null;
  next_action_summary: string | null;
  next_action_due_date: string | null;
  last_meaningful_activity_at: string | null;
  won_date: string | null;
  lost_date: string | null;
  lost_reason: string | null;
  hold_reason: string | null;
  resume_date: string | null;
  source: string;
  remark: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
};

export type OpportunityProductRow = {
  id: number;
  opportunity_id: number;
  product_id: number;
  quantity: number;
  estimated_unit_price_cents: number;
  solution_role: string | null;
  remark: string | null;
};

export type StakeholderRow = {
  opportunity_id: number;
  contact_id: number;
  role: string;
  influence_level: string;
  attitude: string;
  remark: string | null;
};

export type CompetitorRow = {
  id: number;
  opportunity_id: number;
  competitor_name: string;
  product_text: string | null;
  status: string;
  strengths: string | null;
  weaknesses: string | null;
  remark: string | null;
};

const SORT_COLUMNS: Record<string, string> = {
  updatedAt: 'o.updated_at',
  createdAt: 'o.created_at',
  expectedCloseDate: 'o.expected_close_date',
  amountCents: 'o.amount_cents',
  title: 'o.title',
};

export function opportunitySortColumn(sortKey: string | undefined): string {
  return SORT_COLUMNS[sortKey ?? ''] ?? 'o.updated_at';
}

export class OpportunityRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<OpportunityRow | null> {
    return this.db
      .prepare('SELECT * FROM opportunity WHERE id = ?')
      .bind(id)
      .first<OpportunityRow>();
  }

  async list(input: {
    q?: string;
    organizationUnitId?: number;
    ownerAccountId?: number;
    stage?: OpportunityStage;
    status?: OpportunityOutcome;
    budgetStatus?: string;
    parameterInfluence?: OpportunityParameterInfluence;
    productId?: number;
    topicId?: number;
    expectedCloseFrom?: string;
    expectedCloseTo?: string;
    health?: OpportunityHealth;
    missingNextAction?: boolean;
    archived?: boolean;
    sortColumn: string;
    page: number;
    pageSize: number;
    staleDaysByStageJson: Record<OpportunityStage, number>;
    nowIso: string;
  }): Promise<{ rows: OpportunityRow[]; total: number }> {
    const where: string[] = [];
    const having: string[] = [];
    const params: unknown[] = [];
    if (!input.archived) {
      where.push('o.archived_at IS NULL');
    }
    if (input.q) {
      where.push(`(o.title LIKE ? ESCAPE '\\' OR IFNULL(o.remark, '') LIKE ? ESCAPE '\\')`);
      const like = `%${input.q}%`;
      params.push(like, like);
    }
    if (input.organizationUnitId) {
      where.push('o.organization_unit_id = ?');
      params.push(input.organizationUnitId);
    }
    if (input.ownerAccountId) {
      where.push('o.owner_account_id = ?');
      params.push(input.ownerAccountId);
    }
    if (input.stage) {
      where.push('o.stage = ?');
      params.push(input.stage);
    }
    if (input.status) {
      where.push('o.status = ?');
      params.push(input.status);
    }
    if (input.parameterInfluence) {
      where.push('o.parameter_influence = ?');
      params.push(input.parameterInfluence);
    }
    if (input.budgetStatus) {
      where.push(
        'EXISTS (SELECT 1 FROM procurement_need n WHERE n.id = o.procurement_need_id AND n.budget_status = ?)',
      );
      params.push(input.budgetStatus);
    }
    if (input.productId) {
      where.push('EXISTS (SELECT 1 FROM opportunity_product op WHERE op.opportunity_id = o.id AND op.product_id = ?)');
      params.push(input.productId);
    }
    if (input.topicId) {
      where.push(
        `(EXISTS (
           SELECT 1 FROM procurement_need_topic nt
           WHERE nt.procurement_need_id = o.procurement_need_id AND nt.research_topic_id = ?
         ) OR EXISTS (
           SELECT 1 FROM research_project_topic pt
           JOIN procurement_need n2 ON n2.research_project_id = pt.research_project_id
           WHERE n2.id = o.procurement_need_id AND pt.research_topic_id = ?
         ) OR EXISTS (
           SELECT 1 FROM organization_topic ot
           WHERE ot.organization_unit_id = o.organization_unit_id AND ot.research_topic_id = ?
         ))`,
      );
      params.push(input.topicId, input.topicId, input.topicId);
    }
    if (input.expectedCloseFrom) {
      where.push('o.expected_close_date >= ?');
      params.push(input.expectedCloseFrom);
    }
    if (input.expectedCloseTo) {
      where.push('o.expected_close_date <= ?');
      params.push(input.expectedCloseTo);
    }
    if (input.missingNextAction === true) {
      where.push("(o.next_action_summary IS NULL OR o.next_action_summary = '' OR o.next_action_due_date IS NULL)");
    }
    if (input.health) {
      const anchor =
        "IFNULL(o.last_meaningful_activity_at, o.created_at)";
      const days = `(CAST((julianday(? ) - julianday(${anchor})) AS INTEGER))`;
      // julianday on UTC timestamps; Shanghai calendar-day equivalence holds for day-level buckets.
      params.push(input.nowIso);
      switch (input.health) {
        case 'blocked':
          having.push("(o.current_blocker IS NOT NULL AND o.current_blocker != '')");
          break;
        case 'stale':
          having.push(
            `(o.status = 'open' AND (o.current_blocker IS NULL OR o.current_blocker = '') AND ${days} > ${staleCaseExpression(input.staleDaysByStageJson)})`,
          );
          break;
        case 'attention':
          having.push(
            `(o.status = 'open' AND (o.current_blocker IS NULL OR o.current_blocker = '') AND ${days} * 5 >= ${staleCaseExpression(input.staleDaysByStageJson)} * 4 AND ${days} <= ${staleCaseExpression(input.staleDaysByStageJson)})`,
          );
          break;
        case 'healthy':
          having.push(
            `((o.current_blocker IS NOT NULL AND o.current_blocker != '') OR (o.status = 'open' AND ${days} * 5 < ${staleCaseExpression(input.staleDaysByStageJson)} * 4))`,
          );
          break;
      }
    }
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const havingClause = having.length > 0 ? ` AND (${having.join(' OR ')})` : '';
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM opportunity o ${whereClause}${havingClause}`)
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT o.* FROM opportunity o ${whereClause}${havingClause}
         ORDER BY ${input.sortColumn} DESC, o.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<OpportunityRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
  }

  async pipelineStage(stage: OpportunityStage, limit: number): Promise<{
    cards: OpportunityRow[];
    count: number;
    amountCents: number;
    amountTimesProbability: number;
  }> {
    const summary = await this.db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(o.amount_cents), 0) AS amount,
                COALESCE(SUM(o.amount_cents * o.win_probability), 0) AS weighted
         FROM opportunity o
         WHERE o.status = 'open' AND o.archived_at IS NULL AND o.stage = ?`,
      )
      .bind(stage)
      .first<{ count: number; amount: number; weighted: number }>();
    const cards = await this.db
      .prepare(
        `SELECT * FROM (
           SELECT o.* FROM opportunity o
           WHERE o.status = 'open' AND o.archived_at IS NULL AND o.stage = ?
           ORDER BY o.expected_close_date ASC, o.id ASC
           LIMIT ?
         ) ORDER BY expected_close_date ASC, id ASC`,
      )
      .bind(stage, limit)
      .all<OpportunityRow>();
    return {
      cards: cards.results,
      count: summary?.count ?? 0,
      amountCents: summary?.amount ?? 0,
      amountTimesProbability: summary?.weighted ?? 0,
    };
  }

  products(opportunityId: number): Promise<OpportunityProductRow[]> {
    return this.db
      .prepare('SELECT * FROM opportunity_product WHERE opportunity_id = ? ORDER BY product_id')
      .bind(opportunityId)
      .all<OpportunityProductRow>()
      .then((result) => result.results);
  }

  stakeholders(opportunityId: number): Promise<StakeholderRow[]> {
    return this.db
      .prepare(
        'SELECT * FROM opportunity_stakeholder WHERE opportunity_id = ? ORDER BY contact_id, role',
      )
      .bind(opportunityId)
      .all<StakeholderRow>()
      .then((result) => result.results);
  }

  competitors(opportunityId: number): Promise<CompetitorRow[]> {
    return this.db
      .prepare('SELECT * FROM opportunity_competitor WHERE opportunity_id = ? ORDER BY id')
      .bind(opportunityId)
      .all<CompetitorRow>()
      .then((result) => result.results);
  }

  stageHistory(opportunityId: number): Promise<
    Array<{ id: number; from_stage: string | null; to_stage: string; reason: string | null; changed_by_account_id: number; changed_at: string }>
  > {
    return this.db
      .prepare(
        'SELECT * FROM opportunity_stage_history WHERE opportunity_id = ? ORDER BY changed_at DESC, id DESC',
      )
      .bind(opportunityId)
      .all()
      .then((result) => result.results as never);
  }
}

function staleCaseExpression(config: Record<OpportunityStage, number>): string {
  const parts = Object.entries(config).map(
    ([stage, days]) => `WHEN o.stage = '${stage}' THEN ${Number(days)}`,
  );
  return `CASE ${parts.join(' ')} ELSE 30 END`;
}
