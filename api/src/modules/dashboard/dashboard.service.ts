import {
  weightedAmountCents,
  type DashboardSummary,
  type DashboardFunnelStage,
  type DashboardProvinceRow,
  type DashboardOrgRankRow,
  type DashboardWarrantyPreview,
  type DashboardPaymentPreview,
  type OpportunityStage,
} from '@ruiding/shared';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  DashboardRepository,
  forecastHorizonEnd,
  previousMonthRange,
  shanghaiMonthRange,
  type DashboardContext,
} from '../../db/repositories/dashboard.repository';
import { averageCents, computeDeltaPct } from '../../lib/dashboard-math';
import { parseStaleDaysConfig } from '../../lib/opportunity-math';
import { shanghaiToday } from '../../lib/payment-status';

type ModuleName =
  | 'customer_map'
  | 'research'
  | 'opportunity'
  | 'work'
  | 'contract'
  | 'asset'
  | 'service';

export type DashboardWidgetValue = {
  value: number | null;
  count?: number;
  drillDown?: Record<string, string>;
};

type DashboardResponse = DashboardSummary & {
  items?: Array<{ id: number; title: string; dueAt: string; priority: string }>;
};

type HomeBoardSections = {
  funnel?: DashboardFunnelStage[];
  provinces?: DashboardProvinceRow[];
  keyOrganizationRanking?: DashboardOrgRankRow[];
  warrantyPreview?: DashboardWarrantyPreview[];
  paymentPreview?: DashboardPaymentPreview[];
};

type WidgetLoader = () => Promise<Record<string, DashboardWidgetValue>>;

function shanghaiDayBounds(nowIso: string): { startUtc: string; endUtc: string } {
  const offset = 8 * 60 * 60 * 1000;
  const localDay = Math.floor((Date.parse(nowIso) + offset) / 86_400_000);
  const startMs = localDay * 86_400_000 - offset;
  return {
    startUtc: new Date(startMs).toISOString(),
    endUtc: new Date(startMs + 86_400_000).toISOString(),
  };
}

function upcoming7DayEndUtc(nowIso: string): string {
  const offset = 8 * 60 * 60 * 1000;
  const localDay = Math.floor((Date.parse(nowIso) + offset) / 86_400_000);
  const endMs = (localDay + 8) * 86_400_000 - offset;
  return new Date(endMs).toISOString();
}

export class DashboardService {
  constructor(private readonly db: D1Database) {}

  private repo(): DashboardRepository {
    return new DashboardRepository(this.db);
  }

  private async staleConfig(): Promise<Record<OpportunityStage, number>> {
    const setting = await this.db
      .prepare("SELECT value_json FROM system_setting WHERE key = 'opportunity.stale_days_by_stage'")
      .first<{ value_json: string }>();
    return parseStaleDaysConfig(setting?.value_json ?? null);
  }

  private async canViewModule(actor: AccountRow, module: ModuleName): Promise<boolean> {
    if (actor.is_admin === 1) {
      return true;
    }
    const row = await this.db
      .prepare(
        `SELECT can_view FROM account_permission WHERE account_id = ? AND module = ?`,
      )
      .bind(actor.id, module)
      .first<{ can_view: number }>();
    return row?.can_view === 1;
  }

  private async permissions(actor: AccountRow): Promise<Record<ModuleName, boolean>> {
    const modules: ModuleName[] = [
      'customer_map',
      'research',
      'opportunity',
      'work',
      'contract',
      'asset',
      'service',
    ];
    const entries = await Promise.all(
      modules.map(async (module) => [module, await this.canViewModule(actor, module)] as const),
    );
    return Object.fromEntries(entries) as Record<ModuleName, boolean>;
  }

  private envelope(
    asOf: string,
    nowIso: string,
    widgets: Record<string, DashboardWidgetValue>,
    partial = false,
    items?: DashboardResponse['items'],
    sections?: HomeBoardSections,
  ): DashboardResponse {
    return {
      generatedAt: nowIso,
      asOf,
      timezone: 'Asia/Shanghai',
      ...(partial ? { partial: true } : {}),
      widgets,
      ...(items ? { items } : {}),
      ...(sections?.funnel ? { funnel: sections.funnel } : {}),
      ...(sections?.provinces ? { provinces: sections.provinces } : {}),
      ...(sections?.keyOrganizationRanking
        ? { keyOrganizationRanking: sections.keyOrganizationRanking }
        : {}),
      ...(sections?.warrantyPreview ? { warrantyPreview: sections.warrantyPreview } : {}),
      ...(sections?.paymentPreview ? { paymentPreview: sections.paymentPreview } : {}),
    };
  }

  private async loadWidgets(
    loaders: Array<{ module: ModuleName | null; run: WidgetLoader }>,
    perms: Record<ModuleName, boolean>,
    requestId: string,
  ): Promise<{ widgets: Record<string, DashboardWidgetValue>; partial: boolean }> {
    const widgets: Record<string, DashboardWidgetValue> = {};
    let partial = false;
    const allowed = loaders.filter((loader) => loader.module === null || perms[loader.module]);
    await Promise.all(
      allowed.map(async (loader, index) => {
        try {
          const chunk = await loader.run();
          Object.assign(widgets, chunk);
        } catch {
          partial = true;
          widgets[`_error_${index}`] = {
            value: null,
            count: 0,
            drillDown: { _error: 'WIDGET_QUERY_FAILED', requestId },
          };
        }
      }),
    );
    return { widgets, partial };
  }

  private async context(asOf: string, nowIso: string): Promise<DashboardContext> {
    return {
      asOf,
      nowIso,
      staleDaysByStage: await this.staleConfig(),
    };
  }

  private homeOpportunityWidgets(ctx: DashboardContext): WidgetLoader {
    return async () => {
      const repo = this.repo();
      const prevEnd = previousMonthRange(ctx.asOf).end;
      const [active, prevActive, won, stale, missing, overdueNext] = await Promise.all([
        repo.activeOpportunities(),
        repo.activeOpportunitiesAt(prevEnd),
        repo.wonThisMonth(ctx),
        repo.staleOpportunities(ctx),
        repo.missingNextActionCount(),
        repo.overdueNextActionCount(ctx.asOf),
      ]);
      const month = shanghaiMonthRange(ctx.asOf).start.slice(0, 7);
      return {
        activeOpportunities: {
          value: active.amountCents,
          count: active.count,
          drillDown: { status: 'open' },
        },
        homeActiveAmount: {
          value: active.amountCents,
          previousValue: prevActive.amountCents,
          deltaPct: computeDeltaPct(active.amountCents, prevActive.amountCents),
          drillDown: { status: 'open' },
        },
        homeActiveCount: {
          value: active.count,
          previousValue: prevActive.count,
          deltaPct: computeDeltaPct(active.count, prevActive.count),
          drillDown: { status: 'open' },
        },
        activeOpportunitiesWeighted: {
          value: weightedAmountCents(active.amountTimesProbability),
          count: active.count,
          drillDown: { status: 'open' },
        },
        staleOpportunities: {
          value: null,
          count: stale,
          drillDown: { status: 'open', health: 'stale' },
        },
        missingNextAction: {
          value: null,
          count: missing,
          drillDown: { status: 'open', missingNextAction: 'true' },
        },
        overdueNextAction: {
          value: null,
          count: overdueNext,
          drillDown: { status: 'open' },
        },
        wonThisMonth: {
          value: won.amountCents,
          count: won.count,
          drillDown: { status: 'won', wonMonth: month },
        },
      };
    };
  }

  private homeContractWidgets(ctx: DashboardContext): WidgetLoader {
    return async () => {
      const repo = this.repo();
      const currentRange = shanghaiMonthRange(ctx.asOf);
      const prevRange = previousMonthRange(ctx.asOf);
      const [signed, prevSigned] = await Promise.all([
        repo.signedContractsInRange(currentRange),
        repo.signedContractsInRange(prevRange),
      ]);
      const avg = averageCents(signed.amountCents, signed.count);
      const prevAvg = averageCents(prevSigned.amountCents, prevSigned.count);
      return {
        homeSignedAmount: {
          value: signed.amountCents,
          count: signed.count,
          previousValue: prevSigned.amountCents,
          previousCount: prevSigned.count,
          deltaPct: computeDeltaPct(signed.amountCents, prevSigned.amountCents),
          drillDown: { signDateFrom: currentRange.start, signDateTo: currentRange.end },
        },
        homeAvgContractValue: {
          value: avg,
          previousValue: prevAvg,
          deltaPct:
            avg !== null && prevAvg !== null ? computeDeltaPct(avg, prevAvg) : null,
          drillDown: { signDateFrom: currentRange.start, signDateTo: currentRange.end },
        },
      };
    };
  }

  private funnelDrillDown(key: string): Record<string, string> {
    if (key === 'won_month') {
      return { status: 'won' };
    }
    if (key === 'lost_month') {
      return { status: 'lost' };
    }
    if (key === 'tracking_active') {
      return { status: 'open', trackingStatus: '跟进中' };
    }
    if (key === 'tracking_quoted') {
      return { status: 'open', trackingStatus: '已报价' };
    }
    if (key === 'tracking_waiting') {
      return { status: 'open', trackingStatus: '等结果' };
    }
    if (key === 'tracking_other') {
      return { status: 'open', trackingStatus: '其他' };
    }
    return { status: 'open' };
  }

  private async loadHomeSections(
    perms: Record<ModuleName, boolean>,
    ctx: DashboardContext,
    nowIso: string,
  ): Promise<HomeBoardSections> {
    const repo = this.repo();
    const sections: HomeBoardSections = {};
    if (perms.opportunity || perms.research) {
      const funnelRows = await repo.trackingStatusFunnel(ctx);
      sections.funnel = funnelRows.map((row) => ({
        key: row.key,
        label: row.label,
        count: row.count,
        amountCents: row.amountCents,
        drillDown: this.funnelDrillDown(row.key),
      }));
      if (perms.customer_map) {
        const [provinces, keyOrganizationRanking] = await Promise.all([
          repo.activeOpportunitiesByProvince(),
          repo.keyOrganizationRanking(5),
        ]);
        sections.provinces = provinces.map((row) => ({
          province: row.province,
          count: row.count,
          amountCents: row.amountCents,
          drillDown: { status: 'open', province: row.province },
        }));
        sections.keyOrganizationRanking = keyOrganizationRanking.map((row) => ({
          organizationId: row.organizationId,
          name: row.name,
          province: row.province,
          count: row.count,
          amountCents: row.amountCents,
          drillDown: { status: 'open', organizationUnitId: String(row.organizationId) },
        }));
      }
    }
    if (perms.asset) {
      const warrantyRows = await repo.warrantyExpiringPreview(nowIso);
      sections.warrantyPreview = warrantyRows.map((row) => ({
        id: row.id,
        brand: row.brand,
        model: row.model,
        organizationName: row.organizationName,
        warrantyUntil: row.warrantyUntil,
        drillDown: { warrantyExpiring: 'true' },
      }));
    }
    if (perms.contract) {
      const paymentRows = await repo.paymentDuePreview(shanghaiToday(nowIso));
      sections.paymentPreview = paymentRows.map((row) => ({
        contractId: row.contractId,
        contractNo: row.contractNo,
        organizationName: row.organizationName,
        outstandingCents: row.outstandingCents,
        dueDate: row.dueDate,
        status: row.status,
        drillDown: {
          status: row.status === 'overdue' ? 'overdue' : 'due_soon',
          contractId: String(row.contractId),
        },
      }));
    }
    return sections;
  }

  /** slice-06: research module merged into opportunity; only the open-opportunity count remains. */
  private salesWidgets(): WidgetLoader {
    return async () => {
      const count = await this.repo().activeNeeds();
      return {
        activeNeeds: {
          value: null,
          count,
          drillDown: { status: 'open' },
        },
      };
    };
  }

  private customerMapWidgets(asOf: string): WidgetLoader {
    return async () => {
      const { total, related } = await this.repo().keyOrganizationCoverage(asOf);
      return {
        keyOrganizations: {
          value: null,
          count: total,
          drillDown: { importance: 'key' },
        },
        relatedKeyOrganizations: {
          value: null,
          count: related,
          drillDown: { importance: 'key', hasRelationship: 'true' },
        },
        coverageRate: {
          value: total === 0 ? null : Math.round((related / total) * 10_000) / 100,
          count: related,
          drillDown: { importance: 'key', hasRelationship: 'true' },
        },
      };
    };
  }

  private contractWidgets(nowIso: string): WidgetLoader {
    return async () => {
      const totals = await this.repo().financeTotals(shanghaiToday(nowIso));
      return {
        receivable: {
          value: totals.receivableCents,
          drillDown: {},
        },
        received: {
          value: totals.receivedCents,
          drillDown: {},
        },
        overdueReceivable: {
          value: totals.overdueCents,
          drillDown: { status: 'overdue' },
        },
      };
    };
  }

  private assetWidgets(nowIso: string): WidgetLoader {
    return async () => {
      const count = await this.repo().warrantyExpiringCount(nowIso);
      return {
        warrantyExpiring: {
          value: null,
          count,
          drillDown: { warrantyExpiring: 'true' },
        },
      };
    };
  }

  private serviceWidgets(): WidgetLoader {
    return async () => {
      const count = await this.repo().openServiceCasesCount();
      return {
        openServiceCases: {
          value: null,
          count,
          drillDown: { openOnly: 'true' },
        },
      };
    };
  }

  async summary(actor: AccountRow, asOf: string, nowIso: string, requestId: string): Promise<DashboardResponse> {
    const perms = await this.permissions(actor);
    const ctx = await this.context(asOf, nowIso);
    const loaders: Array<{ module: ModuleName | null; run: WidgetLoader }> = [];
    const canSales = perms.opportunity || perms.research;
    const salesModule: ModuleName = perms.opportunity ? 'opportunity' : 'research';
    if (canSales) {
      loaders.push({ module: salesModule, run: this.homeOpportunityWidgets(ctx) });
      loaders.push({ module: salesModule, run: this.salesWidgets() });
    }
    if (perms.contract) {
      loaders.push({ module: 'contract', run: this.homeContractWidgets(ctx) });
    }
    if (perms.work) {
      loaders.push({
        module: 'work',
        run: async () => {
          const bounds = shanghaiDayBounds(nowIso);
          const counts = await this.repo().myWorkCounts({
            assigneeAccountId: actor.id,
            nowIso,
            shanghaiDayStartUtc: bounds.startUtc,
            shanghaiDayEndUtc: bounds.endUtc,
            upcomingEndUtc: upcoming7DayEndUtc(nowIso),
          });
          return {
            myTasksToday: {
              value: null,
              count: counts.today,
              drillDown: { mine: 'true', today: 'true', status: 'pending' },
            },
            myTasksOverdue: {
              value: null,
              count: counts.overdue,
              drillDown: { mine: 'true', overdue: 'true', status: 'pending' },
            },
          };
        },
      });
    }
    const [{ widgets, partial }, sections] = await Promise.all([
      this.loadWidgets(loaders, perms, requestId),
      this.loadHomeSections(perms, ctx, nowIso).catch(() => ({})),
    ]);
    return this.envelope(asOf, nowIso, widgets, partial, undefined, sections);
  }

  async pipeline(actor: AccountRow, asOf: string, nowIso: string, requestId: string): Promise<DashboardResponse> {
    const perms = await this.permissions(actor);
    if (!perms.opportunity) {
      return this.envelope(asOf, nowIso, {});
    }
    const { widgets, partial } = await this.loadWidgets(
      [
        {
          module: 'opportunity',
          run: async () => {
            const stages = await this.repo().pipelineStages();
            const result: Record<string, DashboardWidgetValue> = {};
            for (const stage of stages) {
              result[`stage_${stage.stage}`] = {
                value: stage.amountCents,
                count: stage.count,
                drillDown: {
                  status: 'open',
                  stage: stage.stage,
                },
              };
              result[`stage_${stage.stage}_weighted`] = {
                value: weightedAmountCents(stage.amountTimesProbability),
                count: stage.count,
                drillDown: {
                  status: 'open',
                  stage: stage.stage,
                },
              };
            }
            result.pipelineTotal = {
              value: stages.reduce((sum, row) => sum + row.amountCents, 0),
              count: stages.reduce((sum, row) => sum + row.count, 0),
              drillDown: { status: 'open' },
            };
            result.pipelineTotalWeighted = {
              value: weightedAmountCents(
                stages.reduce((sum, row) => sum + row.amountTimesProbability, 0),
              ),
              count: stages.reduce((sum, row) => sum + row.count, 0),
              drillDown: { status: 'open' },
            };
            return result;
          },
        },
      ],
      perms,
      requestId,
    );
    return this.envelope(asOf, nowIso, widgets, partial);
  }

  async forecast(
    actor: AccountRow,
    asOf: string,
    nowIso: string,
    months: number,
    requestId: string,
  ): Promise<DashboardResponse> {
    const perms = await this.permissions(actor);
    if (!perms.opportunity) {
      return this.envelope(asOf, nowIso, {});
    }
    const ctx = await this.context(asOf, nowIso);
    const { widgets, partial } = await this.loadWidgets(
      [
        {
          module: 'opportunity',
          run: async () => {
            const forecast = await this.repo().forecast(ctx, months);
            const result: Record<string, DashboardWidgetValue> = {
              forecastHorizon: {
                value: null,
                count: months,
                drillDown: {
                  expectedCloseFrom: asOf,
                  expectedCloseTo: forecastHorizonEnd(asOf, months),
                },
              },
              unknownCloseDate: {
                value: forecast.unknown.amountCents,
                count: forecast.unknown.count,
                drillDown: { status: 'open', missingExpectedClose: 'true' },
              },
              unknownCloseDateWeighted: {
                value: weightedAmountCents(forecast.unknown.amountTimesProbability),
                count: forecast.unknown.count,
                drillDown: { status: 'open', missingExpectedClose: 'true' },
              },
            };
            for (const month of forecast.months) {
              result[`month_${month.month}`] = {
                value: month.amountCents,
                count: month.count,
                drillDown: {
                  status: 'open',
                  expectedCloseFrom: `${month.month}-01`,
                  expectedCloseTo: `${month.month}-31`,
                },
              };
              result[`month_${month.month}_weighted`] = {
                value: weightedAmountCents(month.amountTimesProbability),
                count: month.count,
                drillDown: {
                  status: 'open',
                  expectedCloseFrom: `${month.month}-01`,
                  expectedCloseTo: `${month.month}-31`,
                },
              };
            }
            return result;
          },
        },
      ],
      perms,
      requestId,
    );
    return this.envelope(asOf, nowIso, widgets, partial);
  }

  async coverage(actor: AccountRow, asOf: string, nowIso: string, requestId: string): Promise<DashboardResponse> {
    const perms = await this.permissions(actor);
    const loaders: Array<{ module: ModuleName | null; run: WidgetLoader }> = [];
    if (perms.customer_map) loaders.push({ module: 'customer_map', run: this.customerMapWidgets(asOf) });
    const salesPerm = perms.opportunity || perms.research;
    if (salesPerm) loaders.push({ module: 'research', run: this.salesWidgets() });
    const { widgets, partial } = await this.loadWidgets(loaders, perms, requestId);
    return this.envelope(asOf, nowIso, widgets, partial);
  }

  async distribution(
    actor: AccountRow,
    asOf: string,
    nowIso: string,
    dimension: 'product' | 'researchTopic',
    requestId: string,
  ): Promise<DashboardResponse> {
    const perms = await this.permissions(actor);
    if (!perms.opportunity) {
      return this.envelope(asOf, nowIso, {});
    }
    const { widgets, partial } = await this.loadWidgets(
      [
        {
          module: 'opportunity',
          run: async () => {
            const rows =
              dimension === 'product'
                ? await this.repo().distributionByProduct()
                : await this.repo().distributionByResearchTopic();
            const result: Record<string, DashboardWidgetValue> = {
              attributionRule: {
                value: null,
                drillDown: {
                  rule:
                    dimension === 'product'
                      ? 'opportunity_product'
                      : 'organization>contact',
                },
              },
            };
            for (const row of rows) {
              const key = `${dimension}_${row.dimensionId}`;
              result[key] = {
                value: row.amountCents,
                count: row.count,
                drillDown:
                  dimension === 'product'
                    ? { status: 'open', productId: String(row.dimensionId) }
                    : {
                        status: 'open',
                        topicId: String(row.dimensionId),
                        attribution: row.attribution,
                      },
              };
            }
            return result;
          },
        },
      ],
      perms,
      requestId,
    );
    return this.envelope(asOf, nowIso, widgets, partial);
  }

  async finance(actor: AccountRow, asOf: string, nowIso: string, requestId: string): Promise<DashboardResponse> {
    const perms = await this.permissions(actor);
    if (!perms.contract) {
      return this.envelope(asOf, nowIso, {});
    }
    const { widgets, partial } = await this.loadWidgets(
      [{ module: 'contract', run: this.contractWidgets(nowIso) }],
      perms,
      requestId,
    );
    return this.envelope(asOf, nowIso, widgets, partial);
  }

  async service(actor: AccountRow, asOf: string, nowIso: string, requestId: string): Promise<DashboardResponse> {
    const perms = await this.permissions(actor);
    const loaders: Array<{ module: ModuleName | null; run: WidgetLoader }> = [];
    if (perms.asset) loaders.push({ module: 'asset', run: this.assetWidgets(nowIso) });
    if (perms.service) loaders.push({ module: 'service', run: this.serviceWidgets() });
    const { widgets, partial } = await this.loadWidgets(loaders, perms, requestId);
    return this.envelope(asOf, nowIso, widgets, partial);
  }

  async myWork(actor: AccountRow, asOf: string, nowIso: string, requestId: string): Promise<DashboardResponse> {
    const perms = await this.permissions(actor);
    if (!perms.work) {
      return this.envelope(asOf, nowIso, {});
    }
    const bounds = shanghaiDayBounds(nowIso);
    const preview = await this.repo().myWorkPreview(actor.id);
    const { widgets, partial } = await this.loadWidgets(
      [
        {
          module: 'work',
          run: async () => {
            const counts = await this.repo().myWorkCounts({
              assigneeAccountId: actor.id,
              nowIso,
              shanghaiDayStartUtc: bounds.startUtc,
              shanghaiDayEndUtc: bounds.endUtc,
              upcomingEndUtc: upcoming7DayEndUtc(nowIso),
            });
            return {
              today: {
                value: null,
                count: counts.today,
                drillDown: { mine: 'true', today: 'true', status: 'pending' },
              },
              overdue: {
                value: null,
                count: counts.overdue,
                drillDown: { mine: 'true', overdue: 'true', status: 'pending' },
              },
              upcoming7Days: {
                value: null,
                count: counts.upcoming7Days,
                drillDown: { mine: 'true', status: 'pending' },
              },
              previewCount: {
                value: null,
                count: preview.length,
                drillDown: { mine: 'true', status: 'pending' },
              },
            };
          },
        },
      ],
      perms,
      requestId,
    );
    return this.envelope(asOf, nowIso, widgets, partial, preview);
  }
}

export function resolveDashboardAsOf(
  queryAsOf: string | undefined,
  isAdmin: boolean,
  nowIso: string,
): string {
  if (queryAsOf && isAdmin) {
    return queryAsOf;
  }
  return shanghaiToday(nowIso);
}
