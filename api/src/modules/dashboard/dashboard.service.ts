import { readBusinessParameters } from '../system/business-parameters.service';
import type { BusinessParameterSnapshot } from '@ruiding/shared';
import {
  beijingDayBoundsFromUtc,
  weightedAmountCents,
  type DashboardSummary,
  type DashboardFunnelStage,
  type DashboardProvinceRow,
  type DashboardOrgRankRow,
  type DashboardWarrantyPreview,
  type DashboardPaymentPreview,
} from '@ruiding/shared';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  DashboardRepository,
  previousMonthRange,
  shanghaiMonthRange,
  type DashboardContext,
} from '../../db/repositories/dashboard.repository';
import { averageCents, computeDeltaPct } from '../../lib/dashboard-math';
import { shanghaiToday } from '../../lib/payment-status';

type ModuleName =
  | 'customer_map'
  | 'research'
  | 'opportunity'
  | 'work'
  | 'contract'
  | 'payment'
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

type HomeOpportunityReads = {
  active: ReturnType<DashboardRepository['activeOpportunities']>;
  won: ReturnType<DashboardRepository['wonThisMonth']>;
};

function upcoming7DayEndUtc(nowIso: string, days: number): string {
  const offset = 8 * 60 * 60 * 1000;
  const localDay = Math.floor((Date.parse(nowIso) + offset) / 86_400_000);
  const endMs = (localDay + days + 1) * 86_400_000 - offset;
  return new Date(endMs).toISOString();
}

export class DashboardService {
  private parameterSnapshot?: Promise<BusinessParameterSnapshot>;
  private parameters() {
    return (this.parameterSnapshot ??= readBusinessParameters(this.db));
  }
  constructor(private readonly db: D1Database) {}

  private repo(): DashboardRepository {
    return new DashboardRepository(this.db);
  }

  private async canViewModule(actor: AccountRow, module: ModuleName): Promise<boolean> {
    if (actor.is_admin === 1) {
      return true;
    }
    const row = await this.db
      .prepare(`SELECT can_view FROM account_permission WHERE account_id = ? AND module = ?`)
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
      'payment',
      'asset',
      'service',
    ];
    if (actor.is_admin === 1) {
      return Object.fromEntries(modules.map((m) => [m, true])) as Record<ModuleName, boolean>;
    }
    const rows = await this.db
      .prepare('SELECT module, can_view FROM account_permission WHERE account_id = ?')
      .bind(actor.id)
      .all<{ module: string; can_view: number }>();
    const map = new Map(rows.results.map((r) => [r.module, r.can_view === 1]));
    const entries = modules.map((m) => [m, map.get(m) ?? false] as const);
    return Object.fromEntries(entries) as Record<ModuleName, boolean>;
  }

  private async canViewContractAmount(actor: AccountRow): Promise<boolean> {
    if (actor.is_admin === 1) return true;
    const row = await this.db
      .prepare(
        `SELECT can_view_contract_amount FROM account_permission
         WHERE account_id = ? AND module = 'contract'`,
      )
      .bind(actor.id)
      .first<{ can_view_contract_amount: number }>();
    return row?.can_view_contract_amount === 1;
  }

  private async canViewActualContractAmount(actor: AccountRow): Promise<boolean> {
    if (actor.is_admin === 1) return true;
    const row = await this.db
      .prepare(
        `SELECT can_view_actual_contract_amount FROM account_permission
         WHERE account_id = ? AND module = 'contract'`,
      )
      .bind(actor.id)
      .first<{ can_view_actual_contract_amount: number }>();
    return row?.can_view_actual_contract_amount === 1;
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
    };
  }

  private homeOpportunityWidgets(ctx: DashboardContext, sales: HomeOpportunityReads): WidgetLoader {
    return async () => {
      const repo = this.repo();
      const prevEnd = previousMonthRange(ctx.asOf).end;
      const [active, prevActive, won, missing, overdueNext] = await Promise.all([
        sales.active,
        repo.activeOpportunitiesAt(prevEnd),
        sales.won,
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
          deltaPct: avg !== null && prevAvg !== null ? computeDeltaPct(avg, prevAvg) : null,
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
      return { status: 'open', tracking: '跟进中' };
    }
    if (key === 'tracking_quoted') {
      return { status: 'open', tracking: '已报价' };
    }
    if (key === 'tracking_waiting') {
      return { status: 'open', tracking: '等结果' };
    }
    if (key === 'tracking_other') {
      // 其他/未填状态没有对应的精确筛选值，下钻到全部进行中商机。
      return { status: 'open' };
    }
    return { status: 'open' };
  }

  private async loadHomeSections(
    perms: Record<ModuleName, boolean>,
    ctx: DashboardContext,
    nowIso: string,
    canViewActualContractAmount: boolean,
    sales: HomeOpportunityReads | null,
  ): Promise<HomeBoardSections> {
    const repo = this.repo();
    const sections: HomeBoardSections = {};
    const { values } = await this.parameters();
    const [funnelRows, organizations, warrantyRows, paymentRows] = await Promise.all([
      sales ? repo.trackingStatusFunnel(ctx, sales.won) : Promise.resolve(null),
      perms.customer_map
        ? Promise.all([repo.keyOrganizationsByProvince(), repo.keyOrganizationRanking(5)])
        : Promise.resolve(null),
      perms.asset
        ? repo.warrantyExpiringPreview(nowIso, 8, values['notification.warranty_days'] as number)
        : Promise.resolve(null),
      perms.payment && canViewActualContractAmount
        ? repo.paymentDuePreview(shanghaiToday(nowIso), 8, values['payment.due_days'] as number)
        : Promise.resolve(null),
    ]);
    if (funnelRows) {
      sections.funnel = funnelRows.map((row) => ({
        key: row.key,
        label: row.label,
        count: row.count,
        amountCents: row.amountCents,
        drillDown: this.funnelDrillDown(row.key),
      }));
    }
    if (organizations) {
      const [provinces, keyOrganizationRanking] = organizations;
      sections.provinces = provinces.map((row) => ({
        province: row.province,
        count: row.count,
        amountCents: row.amountCents,
        drillDown: { province: row.province, importance: 'key' },
      }));
      sections.keyOrganizationRanking = keyOrganizationRanking.map((row) => ({
        organizationId: row.organizationId,
        name: row.name,
        province: row.province,
        count: row.count,
        amountCents: row.amountCents,
        drillDown: { id: String(row.organizationId) },
      }));
    }
    if (warrantyRows) {
      sections.warrantyPreview = warrantyRows.map((row) => ({
        id: row.id,
        brand: row.brand,
        model: row.model,
        organizationName: row.organizationName,
        warrantyUntil: row.warrantyUntil,
        drillDown: { warrantyExpiring: 'true' },
      }));
    }
    if (paymentRows) {
      sections.paymentPreview = paymentRows.map((row) => ({
        contractId: row.contractId,
        contractNo: row.contractNo,
        contractTitle: row.contractTitle,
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
  private salesWidgets(loadCount: () => Promise<number>): WidgetLoader {
    return async () => {
      const count = await loadCount();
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

  private contractWidgets(nowIso: string, canViewActualContractAmount: boolean): WidgetLoader {
    return async () => {
      const totals = await this.repo().financeTotals(shanghaiToday(nowIso));
      const widgets: Record<string, DashboardWidgetValue> = {
        received: {
          value: totals.receivedCents,
          drillDown: {},
        },
      };
      if (canViewActualContractAmount) {
        widgets.receivable = {
          value: totals.receivableCents,
          drillDown: {},
        };
        widgets.overdueReceivable = {
          value: totals.overdueCents,
          drillDown: { status: 'overdue' },
        };
      }
      return widgets;
    };
  }

  private assetWidgets(nowIso: string): WidgetLoader {
    return async () => {
      const count = await this.repo().warrantyExpiringCount(
        nowIso,
        (await this.parameters()).values['notification.warranty_days'] as number,
      );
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

  async summary(
    actor: AccountRow,
    asOf: string,
    nowIso: string,
    requestId: string,
  ): Promise<DashboardResponse> {
    const [perms, ctx, canViewContractAmount, canViewActualContractAmount] = await Promise.all([
      this.permissions(actor),
      this.context(asOf, nowIso),
      this.canViewContractAmount(actor),
      this.canViewActualContractAmount(actor),
    ]);
    const loaders: Array<{ module: ModuleName | null; run: WidgetLoader }> = [];
    const canSales = perms.opportunity || perms.research;
    const salesModule: ModuleName = perms.opportunity ? 'opportunity' : 'research';
    const repo = this.repo();
    const sales = canSales
      ? { active: repo.activeOpportunities(), won: repo.wonThisMonth(ctx) }
      : null;
    if (sales) {
      loaders.push({ module: salesModule, run: this.homeOpportunityWidgets(ctx, sales) });
      loaders.push({
        module: salesModule,
        run: this.salesWidgets(() => sales.active.then((row) => row.count)),
      });
    }
    if (perms.contract && canViewContractAmount) {
      loaders.push({ module: 'contract', run: this.homeContractWidgets(ctx) });
    }
    if (perms.work) {
      loaders.push({
        module: 'work',
        run: async () => {
          const bounds = beijingDayBoundsFromUtc(nowIso);
          const counts = await this.repo().myWorkCounts({
            assigneeAccountId: actor.id,
            nowIso,
            shanghaiDayStartUtc: bounds.startUtc,
            shanghaiDayEndUtc: bounds.endUtc,
            upcomingEndUtc: upcoming7DayEndUtc(
              nowIso,
              (await this.parameters()).values['notification.due_window_days'] as number,
            ),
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
      this.loadHomeSections(perms, ctx, nowIso, canViewActualContractAmount, sales).catch(
        () => ({}),
      ),
    ]);
    return this.envelope(asOf, nowIso, widgets, partial, undefined, sections);
  }

  async coverage(
    actor: AccountRow,
    asOf: string,
    nowIso: string,
    requestId: string,
  ): Promise<DashboardResponse> {
    const perms = await this.permissions(actor);
    const loaders: Array<{ module: ModuleName | null; run: WidgetLoader }> = [];
    if (perms.customer_map)
      loaders.push({ module: 'customer_map', run: this.customerMapWidgets(asOf) });
    const salesPerm = perms.opportunity || perms.research;
    if (salesPerm)
      loaders.push({ module: 'research', run: this.salesWidgets(() => this.repo().activeNeeds()) });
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
                  rule: dimension === 'product' ? 'opportunity_product' : 'organization>contact',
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

  async finance(
    actor: AccountRow,
    asOf: string,
    nowIso: string,
    requestId: string,
  ): Promise<DashboardResponse> {
    const [perms, canViewActualContractAmount] = await Promise.all([
      this.permissions(actor),
      this.canViewActualContractAmount(actor),
    ]);
    if (!perms.payment) {
      return this.envelope(asOf, nowIso, {});
    }
    const { widgets, partial } = await this.loadWidgets(
      [{ module: 'payment', run: this.contractWidgets(nowIso, canViewActualContractAmount) }],
      perms,
      requestId,
    );
    return this.envelope(asOf, nowIso, widgets, partial);
  }

  async service(
    actor: AccountRow,
    asOf: string,
    nowIso: string,
    requestId: string,
  ): Promise<DashboardResponse> {
    const perms = await this.permissions(actor);
    const loaders: Array<{ module: ModuleName | null; run: WidgetLoader }> = [];
    if (perms.asset) loaders.push({ module: 'asset', run: this.assetWidgets(nowIso) });
    if (perms.service) loaders.push({ module: 'service', run: this.serviceWidgets() });
    const { widgets, partial } = await this.loadWidgets(loaders, perms, requestId);
    return this.envelope(asOf, nowIso, widgets, partial);
  }

  async myWork(
    actor: AccountRow,
    asOf: string,
    nowIso: string,
    requestId: string,
  ): Promise<DashboardResponse> {
    const perms = await this.permissions(actor);
    if (!perms.work) {
      return this.envelope(asOf, nowIso, {});
    }
    const bounds = beijingDayBoundsFromUtc(nowIso);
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
              upcomingEndUtc: upcoming7DayEndUtc(
                nowIso,
                (await this.parameters()).values['notification.due_window_days'] as number,
              ),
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
