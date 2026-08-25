import {
  NEED_STATUSES,
  OPPORTUNITY_STAGES,
  RESEARCH_PROJECT_STATUSES,
  type OpportunityStage,
} from '@ruiding/shared';
import { DEFAULT_STALE_DAYS_BY_STAGE } from '@ruiding/shared';
import { shanghaiToday } from '../../lib/payment-status';

const ACTIVE_PROJECT_STATUSES = RESEARCH_PROJECT_STATUSES.filter((s) =>
  ['planning', 'applying', 'approved', 'active'].includes(s),
);
const ACTIVE_NEED_STATUSES = NEED_STATUSES.filter((s) =>
  ['identified', 'validating', 'active'].includes(s),
);

export type DashboardContext = {
  asOf: string;
  nowIso: string;
  staleDaysByStage: Record<OpportunityStage, number>;
};

export type PipelineStageMetrics = {
  stage: OpportunityStage;
  count: number;
  amountCents: number;
  amountTimesProbability: number;
};

export type ForecastMonthMetrics = {
  month: string;
  count: number;
  amountCents: number;
  amountTimesProbability: number;
};

export type DistributionRow = {
  dimensionId: number;
  label: string;
  count: number;
  amountCents: number;
  attribution: string;
};

export type MyWorkTaskPreview = {
  id: number;
  title: string;
  dueAt: string;
  priority: string;
};

function monthEnd(year: number, month: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

export function shanghaiMonthRange(asOf: string): { start: string; end: string } {
  const parts = asOf.split('-').map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 1;
  return {
    start: `${year}-${String(month).padStart(2, '0')}-01`,
    end: monthEnd(year, month),
  };
}

/** Last day of the month that is `months` natural months after `asOf`'s month. */
export function forecastHorizonEnd(asOf: string, months: number): string {
  const parts = asOf.split('-').map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 1;
  const targetMonth = month + months;
  const targetYear = year + Math.floor((targetMonth - 1) / 12);
  const normalizedMonth = ((targetMonth - 1) % 12) + 1;
  return monthEnd(targetYear, normalizedMonth);
}

/** Start of the calendar month 11 months before `asOf`'s month (12-month window incl. current). */
export function twelveMonthActivityStart(asOf: string): string {
  const parts = asOf.split('-').map(Number);
  let startYear = parts[0] ?? 0;
  let startMonth = (parts[1] ?? 1) - 11;
  while (startMonth <= 0) {
    startMonth += 12;
    startYear -= 1;
  }
  return `${startYear}-${String(startMonth).padStart(2, '0')}-01T00:00:00.000Z`;
}

function staleCaseExpression(config: Record<OpportunityStage, number>): string {
  const parts = Object.entries(config).map(
    ([stage, days]) => `WHEN o.stage = '${stage}' THEN ${Number(days)}`,
  );
  return `CASE ${parts.join(' ')} ELSE ${DEFAULT_STALE_DAYS_BY_STAGE.lead} END`;
}

function inList(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(', ');
}

export class DashboardRepository {
  constructor(private readonly db: D1Database) {}

  async activeOpportunities(): Promise<{ count: number; amountCents: number; amountTimesProbability: number }> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count,
                COALESCE(SUM(amount_cents), 0) AS amount,
                COALESCE(SUM(amount_cents * win_probability), 0) AS weighted
         FROM opportunity
         WHERE archived_at IS NULL AND status = 'open'`,
      )
      .first<{ count: number; amount: number; weighted: number }>();
    return {
      count: row?.count ?? 0,
      amountCents: row?.amount ?? 0,
      amountTimesProbability: row?.weighted ?? 0,
    };
  }

  async wonThisMonth(ctx: DashboardContext): Promise<{ count: number; amountCents: number }> {
    const { start, end } = shanghaiMonthRange(ctx.asOf);
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS amount
         FROM opportunity
         WHERE archived_at IS NULL AND status = 'won'
           AND won_date IS NOT NULL AND won_date >= ? AND won_date <= ?`,
      )
      .bind(start, end)
      .first<{ count: number; amount: number }>();
    return { count: row?.count ?? 0, amountCents: row?.amount ?? 0 };
  }

  async staleOpportunities(ctx: DashboardContext): Promise<number> {
    const anchor = 'IFNULL(o.last_meaningful_activity_at, o.created_at)';
    const days = `(CAST((julianday(?) - julianday(${anchor})) AS INTEGER))`;
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM opportunity o
         WHERE o.archived_at IS NULL AND o.status = 'open'
           AND (o.current_blocker IS NULL OR o.current_blocker = '')
           AND ${days} > ${staleCaseExpression(ctx.staleDaysByStage)}`,
      )
      .bind(ctx.nowIso)
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  async missingNextActionCount(): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM opportunity
         WHERE archived_at IS NULL AND status = 'open'
           AND (next_action_summary IS NULL OR TRIM(next_action_summary) = '' OR next_action_due_date IS NULL)`,
      )
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  async overdueNextActionCount(asOf: string): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM opportunity
         WHERE archived_at IS NULL AND status = 'open'
           AND next_action_summary IS NOT NULL AND TRIM(next_action_summary) != ''
           AND next_action_due_date IS NOT NULL AND next_action_due_date < ?`,
      )
      .bind(asOf)
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  async pipelineStages(): Promise<PipelineStageMetrics[]> {
    const rows = await this.db
      .prepare(
        `SELECT stage,
                COUNT(*) AS count,
                COALESCE(SUM(amount_cents), 0) AS amount,
                COALESCE(SUM(amount_cents * win_probability), 0) AS weighted
         FROM opportunity
         WHERE archived_at IS NULL AND status = 'open'
         GROUP BY stage`,
      )
      .all<{ stage: string; count: number; amount: number; weighted: number }>();
    const byStage = new Map(rows.results.map((row) => [row.stage, row]));
    return OPPORTUNITY_STAGES.map((stage) => {
      const row = byStage.get(stage);
      return {
        stage,
        count: row?.count ?? 0,
        amountCents: row?.amount ?? 0,
        amountTimesProbability: row?.weighted ?? 0,
      };
    });
  }

  async forecast(ctx: DashboardContext, months: number): Promise<{
    months: ForecastMonthMetrics[];
    unknown: { count: number; amountCents: number; amountTimesProbability: number };
  }> {
    const horizonEnd = forecastHorizonEnd(ctx.asOf, months);
    const rows = await this.db
      .prepare(
        `SELECT substr(expected_close_date, 1, 7) AS month,
                COUNT(*) AS count,
                COALESCE(SUM(amount_cents), 0) AS amount,
                COALESCE(SUM(amount_cents * win_probability), 0) AS weighted
         FROM opportunity
         WHERE archived_at IS NULL AND status = 'open'
           AND expected_close_date IS NOT NULL
           AND expected_close_date >= ? AND expected_close_date <= ?
         GROUP BY month
         ORDER BY month ASC`,
      )
      .bind(ctx.asOf, horizonEnd)
      .all<{ month: string; count: number; amount: number; weighted: number }>();
    const unknown = await this.db
      .prepare(
        `SELECT COUNT(*) AS count,
                COALESCE(SUM(amount_cents), 0) AS amount,
                COALESCE(SUM(amount_cents * win_probability), 0) AS weighted
         FROM opportunity
         WHERE archived_at IS NULL AND status = 'open' AND expected_close_date IS NULL`,
      )
      .first<{ count: number; amount: number; weighted: number }>();
    return {
      months: rows.results.map((row) => ({
        month: row.month,
        count: row.count,
        amountCents: row.amount,
        amountTimesProbability: row.weighted,
      })),
      unknown: {
        count: unknown?.count ?? 0,
        amountCents: unknown?.amount ?? 0,
        amountTimesProbability: unknown?.weighted ?? 0,
      },
    };
  }

  async keyOrganizationCoverage(asOf: string): Promise<{ total: number; related: number }> {
    const activityFrom = twelveMonthActivityStart(asOf);
    const row = await this.db
      .prepare(
        `WITH key_roots AS (
           SELECT id FROM organization_unit
           WHERE archived_at IS NULL AND is_internal = 0 AND importance = 'key'
             AND type IN ('university', 'research_institute') AND parent_id IS NULL
         ),
         org_tree AS (
           SELECT kr.id AS root_id, kr.id AS org_id FROM key_roots kr
           UNION ALL
           SELECT ot.root_id, u.id
           FROM organization_unit u
           JOIN org_tree ot ON u.parent_id = ot.org_id
           WHERE u.archived_at IS NULL
         ),
         roots_with_contact AS (
           SELECT DISTINCT ot.root_id
           FROM org_tree ot
           JOIN contact_affiliation ca ON ca.organization_unit_id = ot.org_id AND ca.end_date IS NULL
           JOIN contact c ON c.id = ca.contact_id AND c.archived_at IS NULL
         ),
         roots_with_activity AS (
           SELECT DISTINCT ot.root_id
           FROM org_tree ot
           JOIN activity a ON a.organization_unit_id = ot.org_id AND a.archived_at IS NULL
             AND a.occurred_at >= ?
         ),
         related AS (
           SELECT root_id FROM roots_with_contact
           INTERSECT
           SELECT root_id FROM roots_with_activity
         )
         SELECT (SELECT COUNT(*) FROM key_roots) AS total,
                (SELECT COUNT(*) FROM related) AS related`,
      )
      .bind(activityFrom)
      .first<{ total: number; related: number }>();
    return { total: row?.total ?? 0, related: row?.related ?? 0 };
  }

  async activeProjects(): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM research_project
         WHERE archived_at IS NULL AND status IN (${inList(ACTIVE_PROJECT_STATUSES)})`,
      )
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  async activeNeeds(): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM procurement_need
         WHERE archived_at IS NULL AND status IN (${inList(ACTIVE_NEED_STATUSES)})`,
      )
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  async distributionByProduct(): Promise<DistributionRow[]> {
    const result = await this.db
      .prepare(
        `SELECT p.id AS dimension_id, p.name AS label,
                COUNT(DISTINCT o.id) AS count,
                COALESCE(SUM(o.amount_cents), 0) AS amount
         FROM opportunity o
         JOIN opportunity_product op ON op.opportunity_id = o.id
         JOIN product p ON p.id = op.product_id
         WHERE o.archived_at IS NULL AND o.status = 'open'
         GROUP BY p.id, p.name
         ORDER BY count DESC, p.name ASC
         LIMIT 50`,
      )
      .all<{ dimension_id: number; label: string; count: number; amount: number }>();
    return result.results.map((row) => ({
      dimensionId: row.dimension_id,
      label: row.label,
      count: row.count,
      amountCents: row.amount,
      attribution: 'opportunity_product',
    }));
  }

  async distributionByResearchTopic(): Promise<DistributionRow[]> {
    const result = await this.db
      .prepare(
        `WITH active_opps AS (
           SELECT id, procurement_need_id, organization_unit_id, amount_cents
           FROM opportunity
           WHERE archived_at IS NULL AND status = 'open'
         ),
         attributed AS (
           SELECT o.id,
                  o.amount_cents,
                  COALESCE(
                    (SELECT nt.research_topic_id
                     FROM procurement_need_topic nt
                     WHERE nt.procurement_need_id = o.procurement_need_id
                     ORDER BY nt.research_topic_id ASC LIMIT 1),
                    (SELECT pt.research_topic_id
                     FROM procurement_need n
                     JOIN research_project_topic pt ON pt.research_project_id = n.research_project_id
                     WHERE n.id = o.procurement_need_id
                     ORDER BY pt.research_topic_id ASC LIMIT 1),
                    (SELECT ot.research_topic_id
                     FROM organization_topic ot
                     WHERE ot.organization_unit_id = o.organization_unit_id
                     ORDER BY ot.research_topic_id ASC LIMIT 1)
                  ) AS topic_id,
                  CASE
                    WHEN o.procurement_need_id IS NOT NULL AND EXISTS (
                      SELECT 1 FROM procurement_need_topic nt
                      WHERE nt.procurement_need_id = o.procurement_need_id
                    ) THEN 'procurement_need'
                    WHEN o.procurement_need_id IS NOT NULL AND EXISTS (
                      SELECT 1 FROM procurement_need n
                      JOIN research_project_topic pt ON pt.research_project_id = n.research_project_id
                      WHERE n.id = o.procurement_need_id
                    ) THEN 'research_project'
                    WHEN EXISTS (
                      SELECT 1 FROM organization_topic ot
                      WHERE ot.organization_unit_id = o.organization_unit_id
                    ) THEN 'organization'
                    ELSE 'unattributed'
                  END AS attribution
           FROM active_opps o
         )
         SELECT t.id AS dimension_id, t.name AS label, a.attribution,
                COUNT(*) AS count,
                COALESCE(SUM(a.amount_cents), 0) AS amount
         FROM attributed a
         JOIN research_topic t ON t.id = a.topic_id
         WHERE a.topic_id IS NOT NULL
         GROUP BY t.id, t.name, a.attribution
         ORDER BY count DESC, t.name ASC
         LIMIT 50`,
      )
      .all<{ dimension_id: number; label: string; attribution: string; count: number; amount: number }>();
    return result.results.map((row) => ({
      dimensionId: row.dimension_id,
      label: row.label,
      count: row.count,
      amountCents: row.amount,
      attribution: row.attribution,
    }));
  }

  async financeTotals(todayShanghai: string): Promise<{
    receivableCents: number;
    receivedCents: number;
    overdueCents: number;
  }> {
    const receivable = await this.db
      .prepare(
        `SELECT COALESCE(SUM(amount_cents), 0) AS total
         FROM payment_installment WHERE cancelled_at IS NULL`,
      )
      .first<{ total: number }>();
    const received = await this.db
      .prepare(
        `SELECT COALESCE(SUM(r.amount_cents), 0) AS total
         FROM payment_receipt r
         WHERE r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM payment_receipt rev
             WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
           )`,
      )
      .first<{ total: number }>();
    const overdue = await this.db
      .prepare(
        `SELECT COALESCE(SUM(
           MAX(0, i.amount_cents - COALESCE(eff.received, 0))
         ), 0) AS total
         FROM payment_installment i
         LEFT JOIN (
           SELECT r.payment_installment_id,
                  SUM(r.amount_cents) AS received
           FROM payment_receipt r
           WHERE r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM payment_receipt rev
               WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
             )
           GROUP BY r.payment_installment_id
         ) eff ON eff.payment_installment_id = i.id
         WHERE i.cancelled_at IS NULL
           AND i.due_date < ?
           AND COALESCE(eff.received, 0) < i.amount_cents`,
      )
      .bind(todayShanghai)
      .first<{ total: number }>();
    return {
      receivableCents: receivable?.total ?? 0,
      receivedCents: received?.total ?? 0,
      overdueCents: overdue?.total ?? 0,
    };
  }

  async warrantyExpiringCount(nowIso: string): Promise<number> {
    const today = shanghaiToday(nowIso);
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM asset
         WHERE archived_at IS NULL AND lifecycle_status != 'retired'
           AND warranty_until IS NOT NULL
           AND warranty_until >= ? AND warranty_until <= date(?, '+30 days')`,
      )
      .bind(today, today)
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  async openServiceCasesCount(): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM service_case
         WHERE archived_at IS NULL AND status NOT IN ('closed', 'cancelled')`,
      )
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  async myWorkCounts(input: {
    assigneeAccountId: number;
    nowIso: string;
    shanghaiDayStartUtc: string;
    shanghaiDayEndUtc: string;
    upcomingEndUtc: string;
  }): Promise<{ today: number; overdue: number; upcoming7Days: number }> {
    const base = `FROM task t
      WHERE t.archived_at IS NULL AND t.status = 'pending' AND t.assignee_account_id = ?`;
    const [today, overdue, upcoming] = await Promise.all([
      this.db
        .prepare(`SELECT COUNT(*) AS count ${base} AND t.due_at >= ? AND t.due_at < ?`)
        .bind(input.assigneeAccountId, input.shanghaiDayStartUtc, input.shanghaiDayEndUtc)
        .first<{ count: number }>(),
      this.db
        .prepare(`SELECT COUNT(*) AS count ${base} AND t.due_at < ?`)
        .bind(input.assigneeAccountId, input.nowIso)
        .first<{ count: number }>(),
      this.db
        .prepare(
          `SELECT COUNT(*) AS count ${base}
           AND t.due_at >= ? AND t.due_at < ?`,
        )
        .bind(input.assigneeAccountId, input.shanghaiDayEndUtc, input.upcomingEndUtc)
        .first<{ count: number }>(),
    ]);
    return {
      today: today?.count ?? 0,
      overdue: overdue?.count ?? 0,
      upcoming7Days: upcoming?.count ?? 0,
    };
  }

  async myWorkPreview(assigneeAccountId: number, limit = 8): Promise<MyWorkTaskPreview[]> {
    const result = await this.db
      .prepare(
        `SELECT id, title, due_at, priority FROM task
         WHERE archived_at IS NULL AND status = 'pending' AND assignee_account_id = ?
         ORDER BY
           CASE WHEN due_at < datetime('now') THEN 0 ELSE 1 END,
           due_at ASC,
           id ASC
         LIMIT ?`,
      )
      .bind(assigneeAccountId, limit)
      .all<{ id: number; title: string; due_at: string; priority: string }>();
    return result.results.map((row) => ({
      id: row.id,
      title: row.title,
      dueAt: row.due_at,
      priority: row.priority,
    }));
  }
}
