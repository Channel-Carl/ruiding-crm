import {
  DATA_QUALITY_RULE_META,
  dataQualityRuleCodeSchema,
  type DataQualityCategory,
  type DataQualityIssue,
  type DataQualityIssuesQuery,
  type DataQualityRuleCode,
  type DataQualitySeverity,
  type DataQualitySummary,
  type OpportunityStage,
} from '@ruiding/shared';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  DataQualityRepository,
  type QualityHitRow,
  type RuleQueryContext,
} from '../../db/repositories/data-quality.repository';
import { parseIssueKey, toDataQualityIssue } from '../../lib/data-quality-key';
import { AppError } from '../../lib/errors';
import { parseStaleDaysConfig } from '../../lib/opportunity-math';
import { shanghaiToday } from '../../lib/payment-status';

type ModuleName =
  | 'customer_map'
  | 'research'
  | 'opportunity'
  | 'contract'
  | 'asset'
  | 'service';

const SEVERITY_ORDER: Record<DataQualitySeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};

const ALL_RULES = dataQualityRuleCodeSchema.options;

function emptySummary(generatedAt: string): DataQualitySummary {
  const bySeverity = { error: 0, warning: 0, info: 0 };
  const byCategory = {
    org: 0,
    contact: 0,
    opportunity: 0,
    contract: 0,
    payment: 0,
    asset: 0,
    service: 0,
  };
  return { generatedAt, total: 0, bySeverity, byCategory };
}

export class DataQualityService {
  constructor(private readonly db: D1Database) {}

  private repo(): DataQualityRepository {
    return new DataQualityRepository(this.db);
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
      .prepare(`SELECT can_view FROM account_permission WHERE account_id = ? AND module = ?`)
      .bind(actor.id, module)
      .first<{ can_view: number }>();
    return row?.can_view === 1;
  }

  private async allowedRules(actor: AccountRow): Promise<DataQualityRuleCode[]> {
    const modules = await Promise.all(
      (['customer_map', 'opportunity', 'contract', 'asset', 'service'] as const).map(
        async (module) => [module, await this.canViewModule(actor, module)] as const,
      ),
    );
    const allowed = new Set<ModuleName>(modules.filter(([, ok]) => ok).map(([module]) => module));
    // slice-06: legacy `research` permission keeps working for sales opportunities.
    if (await this.canViewModule(actor, 'research')) {
      allowed.add('opportunity');
    }
    return ALL_RULES.filter((rule) => allowed.has(DATA_QUALITY_RULE_META[rule].module));
  }

  private async queryContext(nowIso: string): Promise<RuleQueryContext> {
    return {
      nowIso,
      today: shanghaiToday(nowIso),
      staleDaysByStage: await this.staleConfig(),
    };
  }

  private rowToIssue(ruleCode: DataQualityRuleCode, row: QualityHitRow): DataQualityIssue {
    return toDataQualityIssue({
      ruleCode,
      entityId: row.entity_id,
      name: row.name,
      ownerAccountId: row.owner_account_id,
      detectedValue: row.detected_value,
      updatedAt: row.updated_at,
    });
  }

  private sortIssues(items: DataQualityIssue[]): DataQualityIssue[] {
    return [...items].sort((a, b) => {
      const severityDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
      if (severityDiff !== 0) return severityDiff;
      const updatedDiff = b.updatedAt.localeCompare(a.updatedAt);
      if (updatedDiff !== 0) return updatedDiff;
      return a.issueKey.localeCompare(b.issueKey);
    });
  }

  async summary(actor: AccountRow, nowIso: string): Promise<DataQualitySummary> {
    const rules = await this.allowedRules(actor);
    if (rules.length === 0) {
      return emptySummary(nowIso);
    }
    const ctx = await this.queryContext(nowIso);
    const counts = await this.repo().countRules(rules, ctx);
    const bySeverity = { error: 0, warning: 0, info: 0 };
    const byCategory: Record<DataQualityCategory, number> = {
      org: 0,
      contact: 0,
      opportunity: 0,
      contract: 0,
      payment: 0,
      asset: 0,
      service: 0,
    };
    let total = 0;
    for (const rule of rules) {
      const count = counts[rule] ?? 0;
      if (count <= 0) continue;
      const meta = DATA_QUALITY_RULE_META[rule];
      total += count;
      bySeverity[meta.severity] += count;
      byCategory[meta.category] += count;
    }
    return { generatedAt: nowIso, total, bySeverity, byCategory };
  }

  async issues(actor: AccountRow, query: DataQualityIssuesQuery, nowIso: string) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const rules = (await this.allowedRules(actor)).filter((rule) => {
      const meta = DATA_QUALITY_RULE_META[rule];
      if (query.category && meta.category !== query.category) return false;
      if (query.severity && meta.severity !== query.severity) return false;
      return true;
    });
    if (rules.length === 0) {
      return { items: [], page, pageSize, total: 0 };
    }
    const ctx = await this.queryContext(nowIso);
    const counts = await this.repo().countRules(rules, ctx);
    const total = rules.reduce((sum, rule) => sum + (counts[rule] ?? 0), 0);
    const fetchLimit = Math.min(total, page * pageSize + pageSize);
    const hits = await Promise.all(
      rules.map(async (rule) => {
        const rows = await this.repo().listRule(rule, ctx, fetchLimit);
        return rows.map((row) => this.rowToIssue(rule, row));
      }),
    );
    const sorted = this.sortIssues(hits.flat());
    const start = (page - 1) * pageSize;
    const items = sorted.slice(start, start + pageSize);
    return { items, page, pageSize, total };
  }

  async context(actor: AccountRow, issueKey: string, nowIso: string) {
    const parsed = parseIssueKey(issueKey);
    if (!parsed) {
      throw new AppError('NOT_FOUND', '待补资料问题不存在');
    }
    const meta = DATA_QUALITY_RULE_META[parsed.ruleCode];
    if (!(await this.canViewModule(actor, meta.module))) {
      throw new AppError('FORBIDDEN', '无权查看该待补资料');
    }
    const ctx = await this.queryContext(nowIso);
    const rows = await this.repo().listRule(parsed.ruleCode, ctx, 500);
    const row = rows.find((item) => item.entity_id === parsed.entityId);
    if (!row) {
      throw new AppError('NOT_FOUND', '待补资料问题不存在或已修复');
    }
    const issue = this.rowToIssue(parsed.ruleCode, row);
    return {
      issueKey,
      issue,
      context: {
        ruleCode: parsed.ruleCode,
        entityType: parsed.entityType,
        entityId: parsed.entityId,
        detectedValue: row.detected_value,
        description: meta.description,
        suggestion: meta.suggestion,
        updatedAt: row.updated_at,
      },
    };
  }
}
