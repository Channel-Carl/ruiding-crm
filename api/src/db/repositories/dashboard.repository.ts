import { OPPORTUNITY_STAGES, type OpportunityStage } from '@ruiding/shared';
import { DEFAULT_STALE_DAYS_BY_STAGE } from '@ruiding/shared';
import { shanghaiToday } from '../../lib/payment-status';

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

export function previousMonthRange(asOf: string): { start: string; end: string } {
  const parts = asOf.split('-').map(Number);
  let year = parts[0] ?? 0;
  let month = (parts[1] ?? 1) - 1;
  if (month <= 0) {
    month = 12;
    year -= 1;
  }
  return {
    start: `${year}-${String(month).padStart(2, '0')}-01`,
    end: monthEnd(year, month),
  };
}

export type TrackingFunnelRow = {
  key: string;
  label: string;
  count: number;
  amountCents: number;
};

export type ProvinceMetricsRow = {
  province: string;
  count: number;
  amountCents: number;
};

export type KeyOrgRankRow = {
  organizationId: number;
  name: string;
  province: string | null;
  count: number;
  amountCents: number;
};

export type WarrantyPreviewRow = {
  id: number;
  brand: string;
  model: string;
  organizationName: string | null;
  warrantyUntil: string;
};

export type PaymentPreviewRow = {
  contractId: number;
  contractNo: string;
  organizationName: string | null;
  outstandingCents: number;
  dueDate: string;
  status: 'overdue' | 'due_soon';
};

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

export class DashboardRepository {
  constructor(private readonly db: D1Database) {}

  async activeOpportunities(): Promise<{ count: number; amountCents: number; amountTimesProbability: number }> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count,
                COALESCE(SUM(amount_cents), 0) AS amount,
                COALESCE(SUM(amount_cents * win_probability), 0) AS weighted
         FROM opportunity
         WHERE archived_at IS NULL AND status IN ('open', 'on_hold')`,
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

  /** slice-06: open (in-progress) opportunities; the legacy research widget was removed. */
  async activeNeeds(): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM opportunity
         WHERE archived_at IS NULL AND status = 'open'`,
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
           SELECT id, organization_unit_id, amount_cents
           FROM opportunity
           WHERE archived_at IS NULL AND status = 'open'
         ),
         attributed AS (
           SELECT o.id,
                  o.amount_cents,
                  COALESCE(
                    (SELECT ot.research_topic_id
                     FROM organization_topic ot
                     WHERE ot.organization_unit_id = o.organization_unit_id
                     ORDER BY ot.research_topic_id ASC LIMIT 1),
                    (SELECT ct.research_topic_id
                     FROM contact_topic ct
                     WHERE ct.contact_id = o.primary_contact_id
                     ORDER BY ct.research_topic_id ASC LIMIT 1)
                  ) AS topic_id,
                  CASE
                    WHEN EXISTS (
                      SELECT 1 FROM organization_topic ot
                      WHERE ot.organization_unit_id = o.organization_unit_id
                    ) THEN 'organization'
                    WHEN o.primary_contact_id IS NOT NULL AND EXISTS (
                      SELECT 1 FROM contact_topic ct
                      WHERE ct.contact_id = o.primary_contact_id
                    ) THEN 'contact'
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

  /** Active pipeline at end of `asOfDate` (Shanghai calendar day). */
  async activeOpportunitiesAt(asOfDate: string): Promise<{ count: number; amountCents: number }> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS amount
         FROM opportunity
         WHERE substr(created_at, 1, 10) <= ?
           AND (archived_at IS NULL OR substr(archived_at, 1, 10) > ?)
           AND (won_date IS NULL OR won_date > ?)
           AND (lost_date IS NULL OR lost_date > ?)`,
      )
      .bind(asOfDate, asOfDate, asOfDate, asOfDate)
      .first<{ count: number; amount: number }>();
    return { count: row?.count ?? 0, amountCents: row?.amount ?? 0 };
  }

  async signedContractsInRange(range: { start: string; end: string }): Promise<{
    count: number;
    amountCents: number;
  }> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS amount
         FROM contract
         WHERE archived_at IS NULL
           AND status IN ('signed', 'performing', 'completed')
           AND sign_date IS NOT NULL
           AND sign_date >= ? AND sign_date <= ?`,
      )
      .bind(range.start, range.end)
      .first<{ count: number; amount: number }>();
    return { count: row?.count ?? 0, amountCents: row?.amount ?? 0 };
  }

  async lostThisMonth(ctx: DashboardContext): Promise<{ count: number; amountCents: number }> {
    const { start, end } = shanghaiMonthRange(ctx.asOf);
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS amount
         FROM opportunity
         WHERE archived_at IS NULL AND status = 'lost'
           AND lost_date IS NOT NULL AND lost_date >= ? AND lost_date <= ?`,
      )
      .bind(start, end)
      .first<{ count: number; amount: number }>();
    return { count: row?.count ?? 0, amountCents: row?.amount ?? 0 };
  }

  async trackingStatusFunnel(ctx: DashboardContext): Promise<TrackingFunnelRow[]> {
    const openRows = await this.db
      .prepare(
        `SELECT
           CASE
             WHEN current_blocker = '跟进中' OR current_blocker IS NULL OR TRIM(current_blocker) = '' THEN 'tracking_active'
             WHEN current_blocker = '已报价' THEN 'tracking_quoted'
             WHEN current_blocker = '等结果' THEN 'tracking_waiting'
             ELSE 'tracking_other'
           END AS bucket,
           COUNT(*) AS count,
           COALESCE(SUM(amount_cents), 0) AS amount
         FROM opportunity
         WHERE archived_at IS NULL AND status = 'open'
         GROUP BY bucket`,
      )
      .all<{ bucket: string; count: number; amount: number }>();
    const byBucket = new Map(openRows.results.map((row) => [row.bucket, row]));
    const [won, lost] = await Promise.all([this.wonThisMonth(ctx), this.lostThisMonth(ctx)]);
    const stages: TrackingFunnelRow[] = [
      {
        key: 'tracking_active',
        label: '跟进中',
        count: byBucket.get('tracking_active')?.count ?? 0,
        amountCents: byBucket.get('tracking_active')?.amount ?? 0,
      },
      {
        key: 'tracking_quoted',
        label: '已报价',
        count: byBucket.get('tracking_quoted')?.count ?? 0,
        amountCents: byBucket.get('tracking_quoted')?.amount ?? 0,
      },
      {
        key: 'tracking_waiting',
        label: '等结果',
        count: byBucket.get('tracking_waiting')?.count ?? 0,
        amountCents: byBucket.get('tracking_waiting')?.amount ?? 0,
      },
      {
        key: 'won_month',
        label: '本月已成交',
        count: won.count,
        amountCents: won.amountCents,
      },
      {
        key: 'lost_month',
        label: '本月丢单',
        count: lost.count,
        amountCents: lost.amountCents,
      },
    ];
    const other = byBucket.get('tracking_other');
    if (other && other.count > 0) {
      stages.splice(3, 0, {
        key: 'tracking_other',
        label: '其他',
        count: other.count,
        amountCents: other.amount,
      });
    }
    return stages;
  }

  async activeOpportunitiesByProvince(): Promise<ProvinceMetricsRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT
           CASE
             WHEN ou.province IS NULL OR TRIM(ou.province) = '' THEN '未填写'
             ELSE TRIM(ou.province)
           END AS province,
           COUNT(*) AS count,
           COALESCE(SUM(o.amount_cents), 0) AS amount
         FROM opportunity o
         JOIN organization_unit ou ON ou.id = o.organization_unit_id
         WHERE o.archived_at IS NULL AND o.status IN ('open', 'on_hold')
         GROUP BY province
         ORDER BY amount DESC, count DESC, province ASC`,
      )
      .all<{ province: string; count: number; amount: number }>();
    return rows.results.map((row) => ({
      province: row.province,
      count: row.count,
      amountCents: row.amount,
    }));
  }

  async keyOrganizationRanking(limit = 5): Promise<KeyOrgRankRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ou.id AS organization_id,
                ou.name,
                ou.province,
                COUNT(*) AS count,
                COALESCE(SUM(o.amount_cents), 0) AS amount
         FROM opportunity o
         JOIN organization_unit ou ON ou.id = o.organization_unit_id
         WHERE o.archived_at IS NULL AND o.status IN ('open', 'on_hold')
           AND ou.archived_at IS NULL AND ou.importance = 'key'
         GROUP BY ou.id, ou.name, ou.province
         ORDER BY amount DESC, count DESC, ou.name ASC
         LIMIT ?`,
      )
      .bind(limit)
      .all<{ organization_id: number; name: string; province: string | null; count: number; amount: number }>();
    return rows.results.map((row) => ({
      organizationId: row.organization_id,
      name: row.name,
      province: row.province,
      count: row.count,
      amountCents: row.amount,
    }));
  }

  async warrantyExpiringPreview(nowIso: string, limit = 8): Promise<WarrantyPreviewRow[]> {
    const today = shanghaiToday(nowIso);
    const rows = await this.db
      .prepare(
        `SELECT a.id, a.brand, a.model, a.warranty_until,
                ou.name AS organization_name
         FROM asset a
         LEFT JOIN organization_unit ou ON ou.id = a.installed_organization_unit_id
         WHERE a.archived_at IS NULL AND a.lifecycle_status != 'retired'
           AND a.warranty_until IS NOT NULL
           AND a.warranty_until >= ? AND a.warranty_until <= date(?, '+30 days')
         ORDER BY a.warranty_until ASC, a.id ASC
         LIMIT ?`,
      )
      .bind(today, today, limit)
      .all<{
        id: number;
        brand: string;
        model: string;
        warranty_until: string;
        organization_name: string | null;
      }>();
    return rows.results.map((row) => ({
      id: row.id,
      brand: row.brand,
      model: row.model,
      organizationName: row.organization_name,
      warrantyUntil: row.warranty_until,
    }));
  }

  async paymentDuePreview(todayShanghai: string, limit = 8): Promise<PaymentPreviewRow[]> {
    const dueSoonEnd = new Date(`${todayShanghai}T00:00:00+08:00`);
    dueSoonEnd.setDate(dueSoonEnd.getDate() + 7);
    const dueSoonEndStr = dueSoonEnd.toISOString().slice(0, 10);
    const rows = await this.db
      .prepare(
        `SELECT c.id AS contract_id,
                c.contract_no,
                buyer.name_snapshot AS organization_name,
                i.due_date,
                MAX(0, i.amount_cents - COALESCE(eff.received, 0)) AS outstanding
         FROM payment_installment i
         JOIN contract c ON c.id = i.contract_id AND c.archived_at IS NULL
         LEFT JOIN contract_party buyer
           ON buyer.contract_id = c.id AND buyer.role = 'buyer'
         LEFT JOIN (
           SELECT r.payment_installment_id, SUM(r.amount_cents) AS received
           FROM payment_receipt r
           WHERE r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM payment_receipt rev
               WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
             )
           GROUP BY r.payment_installment_id
         ) eff ON eff.payment_installment_id = i.id
         WHERE i.cancelled_at IS NULL
           AND COALESCE(eff.received, 0) < i.amount_cents
           AND (
             i.due_date < ?
             OR (i.due_date >= ? AND i.due_date <= ?)
           )
         ORDER BY
           CASE WHEN i.due_date < ? THEN 0 ELSE 1 END,
           i.due_date ASC,
           c.id ASC
         LIMIT ?`,
      )
      .bind(todayShanghai, todayShanghai, dueSoonEndStr, todayShanghai, limit)
      .all<{
        contract_id: number;
        contract_no: string;
        organization_name: string | null;
        due_date: string;
        outstanding: number;
      }>();
    return rows.results.map((row) => ({
      contractId: row.contract_id,
      contractNo: row.contract_no,
      organizationName: row.organization_name,
      outstandingCents: row.outstanding,
      dueDate: row.due_date,
      status: row.due_date < todayShanghai ? 'overdue' : 'due_soon',
    }));
  }
}
