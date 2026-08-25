import {
  weightedAmountCents,
  type DashboardSummary,
  type OpportunityStage,
} from '@ruiding/shared';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  DashboardRepository,
  forecastHorizonEnd,
  type DashboardContext,
} from '../../db/repositories/dashboard.repository';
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
  ): DashboardResponse {
    return {
      generatedAt: nowIso,
      asOf,
      timezone: 'Asia/Shanghai',
      ...(partial ? { partial: true } : {}),
      widgets,
      ...(items ? { items } : {}),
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

  private opportunityWidgets(ctx: DashboardContext): WidgetLoader {
    return async () => {
      const repo = this.repo();
      const [active, won, stale, missing, overdueNext] = await Promise.all([
        repo.activeOpportunities(),
        repo.wonThisMonth(ctx),
        repo.staleOpportunities(ctx),
        repo.missingNextActionCount(),
        repo.overdueNextActionCount(ctx.asOf),
      ]);
      return {
        activeOpportunities: {
          value: active.amountCents,
          count: active.count,
          drillDown: { status: 'open' },
        },
        activeOpportunitiesWeighted: {
          value: weightedAmountCents(active.amountTimesProbability),
          count: active.count,
          drillDown: { status: 'open' },
        },
        wonThisMonth: {
          value: won.amountCents,
          count: won.count,
          drillDown: { status: 'won' },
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
      };
    };
  }

  private researchWidgets(): WidgetLoader {
    return async () => {
      const repo = this.repo();
      const [activeProjects, activeNeeds] = await Promise.all([
        repo.activeProjects(),
        repo.activeNeeds(),
      ]);
      return {
        activeProjects: {
          value: null,
          count: activeProjects,
          drillDown: { status: 'planning' },
        },
        activeNeeds: {
          value: null,
          count: activeNeeds,
          drillDown: { status: 'identified' },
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
    if (perms.opportunity) loaders.push({ module: 'opportunity', run: this.opportunityWidgets(ctx) });
    if (perms.research) loaders.push({ module: 'research', run: this.researchWidgets() });
    if (perms.customer_map) loaders.push({ module: 'customer_map', run: this.customerMapWidgets(asOf) });
    if (perms.contract) loaders.push({ module: 'contract', run: this.contractWidgets(nowIso) });
    if (perms.asset) loaders.push({ module: 'asset', run: this.assetWidgets(nowIso) });
    if (perms.service) loaders.push({ module: 'service', run: this.serviceWidgets() });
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
    const { widgets, partial } = await this.loadWidgets(loaders, perms, requestId);
    return this.envelope(asOf, nowIso, widgets, partial);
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
    if (perms.research) loaders.push({ module: 'research', run: this.researchWidgets() });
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
                      : 'procurement_need>research_project>organization',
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
