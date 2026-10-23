import { prepareBusinessFields } from '../../lib/business-field-requirements';
import { opportunityStoredSnapshot } from '../../db/transaction/opportunity-audit';
import {
  isBackwardStageMove,
  isLargeStageJump,
  STAGE_DEFAULT_PROBABILITY,
  OPPORTUNITY_STATUS_LABELS,
  labelOf,
  type OpportunityOutcome,
  type OpportunityParameterInfluence,
  type OpportunitySource,
  type OpportunityStage,
  type OpportunityTrackingBucket,
  TRACKING_STATUS_PRESETS,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText, firstOrganizationUnitId } from '../../lib/form-defaults';
import {
  auditStatement,
  guardedAuditStatement,
  auditObjectSql,
} from '../../db/transaction/audit-and-settings';
import { runGuardedBatch } from '../../db/transaction/guarded-batch';
import { escapeLike } from '../../lib/query';
import { shanghaiToday } from '../../lib/payment-status';
import type { AccountRow } from '../../db/repositories/account.repository';
import { isMissingNextAction, sumLineAmounts } from '../../lib/opportunity-math';
import {
  opportunityOrderBy,
  OpportunityRepository,
  type CompetitorRow,
  type OpportunityProductRow,
  type OpportunityRow,
  type StakeholderRow,
} from '../../db/repositories/opportunity.repository';

const OPPORTUNITY_RELATION_COLUMNS = {
  opportunity_product: {
    id: 'id',
    opportunityId: 'opportunity_id',
    productId: 'product_id',
    quantity: 'quantity',
    estimatedUnitPriceCents: 'estimated_unit_price_cents',
    solutionRole: 'solution_role',
    remark: 'remark',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
  opportunity_stakeholder: {
    opportunityId: 'opportunity_id',
    contactId: 'contact_id',
    role: 'role',
    influenceLevel: 'influence_level',
    attitude: 'attitude',
    remark: 'remark',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
  opportunity_competitor: {
    id: 'id',
    opportunityId: 'opportunity_id',
    competitorName: 'competitor_name',
    productText: 'product_text',
    status: 'status',
    strengths: 'strengths',
    weaknesses: 'weaknesses',
    remark: 'remark',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
  opportunity_stage_history: {
    id: 'id',
    opportunityId: 'opportunity_id',
    fromStage: 'from_stage',
    toStage: 'to_stage',
    reason: 'reason',
    changedByAccountId: 'changed_by_account_id',
    changedAt: 'changed_at',
  },
} as const;
type OpportunityRelation = keyof typeof OPPORTUNITY_RELATION_COLUMNS;
function opportunityRelationSnapshot(table: OpportunityRelation) {
  return auditObjectSql(
    Object.fromEntries(
      Object.entries(OPPORTUNITY_RELATION_COLUMNS[table]).map(([key, column]) => [
        key,
        { sql: `r.${column}` },
      ]),
    ),
  );
}

interface ServiceBase {
  actor: AccountRow;
  now: string;
  requestId: string;
  ipHash: string | null;
}

/** Daily tracking presets that drive status transitions (slice 06). */
const TRACKING_WON = TRACKING_STATUS_PRESETS[3];
const TRACKING_LOST = TRACKING_STATUS_PRESETS[4];
const TRACKING_STRIP_PRESETS = TRACKING_STATUS_PRESETS.filter(
  (label) => label !== TRACKING_WON && label !== TRACKING_LOST,
);
const TRACKING_OTHER_LABEL = '其他';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Beijing calendar-month window around a UTC instant (stats denominators). */
function monthWindow(nowIso: string) {
  const today = shanghaiToday(nowIso);
  const parts = today.split('-').map(Number);
  const year = parts[0] ?? 1970;
  const month = parts[1] ?? 1;
  const monthStart = `${year}-${pad2(month)}-01`;
  const monthEnd = `${year}-${pad2(month)}-${pad2(new Date(Date.UTC(year, month, 0)).getUTCDate())}`;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevStart = `${prevYear}-${pad2(prevMonth)}-01`;
  const prevEnd = `${prevYear}-${pad2(prevMonth)}-${pad2(new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate())}`;
  const monthStartUtcIso = new Date(
    Date.parse(`${monthStart}T00:00:00Z`) - 8 * 60 * 60 * 1000,
  ).toISOString();
  return { monthStart, monthEnd, prevStart, prevEnd, monthStartUtcIso };
}

function toPublic(row: OpportunityRow) {
  return {
    id: row.id,
    previousOpportunityId: row.previous_opportunity_id,
    organizationUnitId: row.organization_unit_id,
    primaryContactId: row.primary_contact_id,
    title: row.title,
    ownerAccountId: row.owner_account_id,
    status: row.status as OpportunityOutcome,
    stage: row.stage as OpportunityStage,
    amountCents: row.amount_cents,
    amountOverrideReason: row.amount_override_reason,
    expectedCloseDate: row.expected_close_date,
    winProbability: row.win_probability,
    probabilityOverrideReason: row.probability_override_reason,
    parameterInfluence: row.parameter_influence as OpportunityParameterInfluence,
    currentBlocker: row.current_blocker,
    nextActionSummary: row.next_action_summary,
    nextActionDueDate: row.next_action_due_date,
    lastMeaningfulActivityAt: row.last_meaningful_activity_at,
    wonDate: row.won_date,
    lostDate: row.lost_date,
    lostReason: row.lost_reason,
    holdReason: row.hold_reason,
    resumeDate: row.resume_date,
    projectName: row.project_name,
    projectCode: row.project_code,
    fundingSource: row.funding_source,
    sourceLabel: row.source_label,
    source: row.source as OpportunitySource,
    remark: row.remark,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

function toPublicProduct(row: OpportunityProductRow) {
  return {
    id: row.id,
    productId: row.product_id,
    quantity: row.quantity,
    estimatedUnitPriceCents: row.estimated_unit_price_cents,
    solutionRole: row.solution_role,
    remark: row.remark,
  };
}

function toPublicStakeholder(row: StakeholderRow) {
  return {
    contactId: row.contact_id,
    role: row.role,
    influenceLevel: row.influence_level,
    attitude: row.attitude,
    remark: row.remark,
  };
}

function toPublicCompetitor(row: CompetitorRow) {
  return {
    id: row.id,
    competitorName: row.competitor_name,
    productText: row.product_text,
    status: row.status,
    strengths: row.strengths,
    weaknesses: row.weaknesses,
    remark: row.remark,
  };
}

export class OpportunityService {
  constructor(private readonly db: D1Database) {}

  private repo(): OpportunityRepository {
    return new OpportunityRepository(this.db);
  }

  private derive(row: OpportunityRow) {
    return {
      missingNextAction: isMissingNextAction(row.next_action_summary, row.next_action_due_date),
    };
  }

  async get(id: number, _nowIso?: string) {
    const repo = this.repo();
    const row = await repo.findById(id);
    if (!row) {
      throw new AppError('NOT_FOUND', '找不到这个销售机会。请返回列表刷新后再打开。');
    }
    const [products, stakeholders, competitors] = await Promise.all([
      repo.products(id),
      repo.stakeholders(id),
      repo.competitors(id),
    ]);
    const orgRow = await this.db
      .prepare('SELECT name FROM organization_unit WHERE id = ?')
      .bind(row.organization_unit_id)
      .first<{ name: string }>();
    const contactRow = row.primary_contact_id
      ? await this.db
          .prepare('SELECT name FROM contact WHERE id = ?')
          .bind(row.primary_contact_id)
          .first<{ name: string }>()
      : null;
    const warnings = await this.stakeholderWarnings(
      row.organization_unit_id,
      stakeholders.map((item) => item.contact_id),
    );
    return {
      ...toPublic(row),
      organizationName: orgRow?.name ?? '',
      primaryContactName: contactRow?.name ?? null,
      products: products.map(toPublicProduct),
      stakeholders: stakeholders.map(toPublicStakeholder),
      competitors: competitors.map(toPublicCompetitor),
      warnings,
      ...this.derive(row),
    };
  }

  async list(input: {
    q?: string;
    organizationUnitId?: number;
    ownerAccountId?: number;
    stage?: OpportunityStage;
    status?: OpportunityOutcome;
    trackingStatus?: string;
    source?: OpportunitySource;
    parameterInfluence?: OpportunityParameterInfluence;
    productId?: number;
    expectedCloseFrom?: string;
    expectedCloseTo?: string;
    missingNextAction?: boolean;
    archived?: boolean;
    sort?: string;
    page: number;
    pageSize: number;
  }) {
    const { rows, total } = await this.repo().list({
      q: input.q ? escapeLike(input.q.trim()) : undefined,
      organizationUnitId: input.organizationUnitId,
      ownerAccountId: input.ownerAccountId,
      stage: input.stage,
      status: input.status,
      trackingStatus: input.trackingStatus,
      source: input.source,
      parameterInfluence: input.parameterInfluence,
      productId: input.productId,
      expectedCloseFrom: input.expectedCloseFrom,
      expectedCloseTo: input.expectedCloseTo,
      missingNextAction: input.missingNextAction,
      archived: input.archived ?? false,
      orderBy: opportunityOrderBy(input.sort),
      page: input.page,
      pageSize: input.pageSize,
    });
    const items = await this.resolveListItems(rows);
    return {
      items,
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  /** Enrich list rows with organization/contact/owner display names (batched, no N+1). */
  private async resolveListItems(rows: OpportunityRow[]) {
    const orgIds = [...new Set(rows.map((row) => row.organization_unit_id))];
    const contactIds = [
      ...new Set(
        rows
          .map((row) => row.primary_contact_id)
          .filter((id): id is number => typeof id === 'number'),
      ),
    ];
    const ownerIds = [...new Set(rows.map((row) => row.owner_account_id))];
    const [orgNames, contactNames, ownerNames] = await Promise.all([
      this.idNameMap('organization_unit', 'name', orgIds),
      this.idNameMap('contact', 'name', contactIds),
      this.idNameMap('account', 'display_name', ownerIds),
    ]);
    return rows.map((row) => ({
      ...toPublic(row),
      ...this.derive(row),
      organizationName: orgNames.get(row.organization_unit_id) ?? '',
      primaryContactName: row.primary_contact_id
        ? (contactNames.get(row.primary_contact_id) ?? null)
        : null,
      ownerName: ownerNames.get(row.owner_account_id) ?? '',
    }));
  }

  /** Table/column pairs are internal literals only ?? never user input. */
  private async idNameMap(
    table: 'organization_unit' | 'contact' | 'account',
    column: 'name' | 'display_name',
    ids: number[],
  ): Promise<Map<number, string>> {
    const map = new Map<number, string>();
    if (ids.length === 0) {
      return map;
    }
    const placeholders = ids.map(() => '?').join(',');
    const result = await this.db
      .prepare(`SELECT id, ${column} AS name FROM ${table} WHERE id IN (${placeholders})`)
      .bind(...ids)
      .all<{ id: number; name: string }>();
    for (const row of result.results) {
      map.set(row.id, row.name);
    }
    return map;
  }

  /** Aggregated header metrics for the opportunities list page. */
  async stats(nowIso: string) {
    const repo = this.repo();
    const window = monthWindow(nowIso);
    const [
      active,
      activePrev,
      monthExpected,
      monthExpectedPrev,
      distribution,
      wonMonth,
      lostMonth,
    ] = await Promise.all([
      repo.activeSummary(),
      repo.activeSummaryAsOf(window.monthStartUtcIso, window.monthStart),
      repo.expectedCloseSummary(window.monthStart, window.monthEnd, false),
      repo.expectedCloseSummary(window.prevStart, window.prevEnd, true),
      repo.trackingDistribution(),
      repo.outcomeSummary('won'),
      repo.outcomeSummary('lost'),
    ]);
    const presets = [...TRACKING_STRIP_PRESETS];
    const byLabel = new Map(distribution.map((row) => [row.label, row]));
    const buckets: OpportunityTrackingBucket[] = presets.map((label) => ({
      label,
      count: byLabel.get(label)?.count ?? 0,
      amountCents: byLabel.get(label)?.amountCents ?? 0,
      kind: 'tracking',
    }));
    let otherCount = 0;
    let otherAmountCents = 0;
    for (const row of distribution) {
      if (!(TRACKING_STRIP_PRESETS as readonly string[]).includes(row.label)) {
        otherCount += row.count;
        otherAmountCents += row.amountCents;
      }
    }
    buckets.push({
      label: TRACKING_WON,
      count: wonMonth.count,
      amountCents: wonMonth.amountCents,
      kind: 'won',
    });
    buckets.push({
      label: TRACKING_LOST,
      count: lostMonth.count,
      amountCents: lostMonth.amountCents,
      kind: 'lost',
    });
    const byPreset = new Map(buckets.map((bucket) => [bucket.label, bucket]));
    const tracking = TRACKING_STATUS_PRESETS.map((label) => byPreset.get(label)!);
    tracking.push({
      label: TRACKING_OTHER_LABEL,
      count: otherCount,
      amountCents: otherAmountCents,
      kind: 'other',
    });
    return {
      activeCount: active.count,
      activeCountPrev: activePrev.count,
      activeAmountCents: active.amountCents,
      activeAmountCentsPrev: activePrev.amountCents,
      monthExpectedCents: monthExpected,
      monthExpectedCentsPrev: monthExpectedPrev,
      tracking,
    };
  }

  /** Warnings (never errors) when stakeholder contacts lack a current affiliation inside the opp org tree. */
  private async stakeholderWarnings(
    organizationUnitId: number,
    contactIds: number[],
  ): Promise<string[]> {
    const warnings: string[] = [];
    for (const contactId of [...new Set(contactIds)]) {
      const row = await this.db
        .prepare(
          `WITH RECURSIVE subtree(id) AS (
             SELECT id FROM organization_unit WHERE id = ?
             UNION ALL
             SELECT u.id FROM organization_unit u JOIN subtree s ON u.parent_id = s.id
           )
           SELECT 1 AS hit
           FROM contact_affiliation a
           WHERE a.contact_id = ? AND a.end_date IS NULL
             AND a.organization_unit_id IN (SELECT id FROM subtree)
           LIMIT 1`,
        )
        .bind(organizationUnitId, contactId)
        .first<{ hit: number }>();
      if (!row) {
        warnings.push(`相关人员 ${contactId} 在该销售机会所属机构下没有当前任职，请核实`);
      }
    }
    return warnings;
  }

  private validateProbability(
    stage: OpportunityStage,
    winProbability?: number,
    reason?: string | null,
  ): number {
    if (winProbability === undefined) {
      return STAGE_DEFAULT_PROBABILITY[stage];
    }
    if (winProbability !== STAGE_DEFAULT_PROBABILITY[stage] && !reason) {
      throw new AppError(
        'OPPORTUNITY_PROBABILITY_OVERRIDE_REASON_REQUIRED',
        '赢单概率和默认值不同，请填写原因后再保存',
        { probabilityOverrideReason: '必填' },
      );
    }
    return winProbability;
  }

  async create(
    input: ServiceBase & {
      previousOpportunityId?: number | null;
      organizationUnitId?: number;
      primaryContactId?: number | null;
      title?: string;
      ownerAccountId?: number;
      stage?: OpportunityStage;
      amountCents?: number | null;
      amountOverrideReason?: string | null;
      expectedCloseDate?: string | null;
      winProbability?: number;
      probabilityOverrideReason?: string | null;
      parameterInfluence?: OpportunityParameterInfluence;
      currentBlocker?: string | null;
      lostReason?: string;
      nextActionSummary?: string | null;
      nextActionDueDate?: string | null;
      projectName?: string | null;
      projectCode?: string | null;
      fundingSource?: string | null;
      sourceLabel?: string | null;
      source?: OpportunitySource;
      remark?: string | null;
    },
  ) {
    const fieldCheck = await prepareBusinessFields(this.db, 'opportunity.create', input);
    const organizationUnitId = input.organizationUnitId ?? (await firstOrganizationUnitId(this.db));
    const title = defaultText(input.title, '未命名销售机会');
    const source = input.source ?? 'other';
    const stage = input.stage ?? 'lead';
    const currentBlocker = input.currentBlocker?.trim() || null;
    const org = await this.db
      .prepare('SELECT id FROM organization_unit WHERE id = ? AND archived_at IS NULL')
      .bind(organizationUnitId)
      .first<{ id: number }>();
    if (!org) {
      throw new AppError('NOT_FOUND', '所选机构不存在或已归档，请重新选择所属机构。');
    }
    if (input.primaryContactId) {
      const contact = await this.db
        .prepare('SELECT id FROM contact WHERE id = ?')
        .bind(input.primaryContactId)
        .first<{ id: number }>();
      if (!contact) {
        throw new AppError('NOT_FOUND', '所选主要联系人不存在，请重新选择。');
      }
    }
    // Tracking status drives the outcome fields (slice-06 ??3.1).
    let status: 'open' | 'won' | 'lost' = 'open';
    let wonDate: string | null = null;
    let lostDate: string | null = null;
    let lostReason: string | null = null;
    if (currentBlocker === TRACKING_WON) {
      status = 'won';
      wonDate = shanghaiToday(input.now);
    } else if (currentBlocker === TRACKING_LOST) {
      status = 'lost';
      lostDate = shanghaiToday(input.now);
      lostReason = input.lostReason ?? 'other';
    }
    const winProbability = this.validateProbability(
      stage,
      input.winProbability,
      input.probabilityOverrideReason,
    );

    const insert = this.db
      .prepare(
        `INSERT INTO opportunity (
           previous_opportunity_id, organization_unit_id, primary_contact_id, title,
           owner_account_id, status, stage, amount_cents, expected_close_date,
           win_probability, probability_override_reason, parameter_influence,
           current_blocker, next_action_summary, next_action_due_date,
           project_name, project_code, funding_source, source_label,
           source, remark, won_date, lost_date, lost_reason,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.previousOpportunityId ?? null,
        organizationUnitId,
        input.primaryContactId ?? null,
        title,
        input.ownerAccountId ?? input.actor.id,
        status,
        stage,
        input.amountCents ?? 0,
        input.expectedCloseDate ?? null,
        winProbability,
        input.probabilityOverrideReason ?? null,
        input.parameterInfluence ?? 'none',
        currentBlocker,
        input.nextActionSummary?.trim() || null,
        input.nextActionDueDate ?? null,
        input.projectName?.trim() || null,
        input.projectCode?.trim() || null,
        input.fundingSource?.trim() || null,
        input.sourceLabel?.trim() || null,
        source,
        input.remark?.trim() || null,
        wonDate,
        lostDate,
        lostReason,
        input.now,
        input.now,
      );
    const operationId = crypto.randomUUID();
    const createAudit = auditStatement({
      accountId: input.actor.id,
      action: 'opportunity.create',
      entityType: 'opportunity',
      entityId: { sql: 'o.id', params: [] },
      after: opportunityStoredSnapshot(),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { operationId },
      rowSource: { sql: 'FROM opportunity o WHERE o.id = last_insert_rowid()', params: [] },
    });
    const historyInsert = this.db
      .prepare(
        `INSERT INTO opportunity_stage_history (opportunity_id, from_stage, to_stage, changed_by_account_id, changed_at)
      VALUES ((SELECT entity_id FROM audit_log WHERE id = last_insert_rowid() AND action = 'opportunity.create'), NULL, ?, ?, ?)`,
      )
      .bind(stage, input.actor.id, input.now);
    const results = await runGuardedBatch(this.db, [
      insert,
      this.db.prepare(createAudit.sql).bind(...createAudit.params),
      historyInsert,
      this.relationAudit(
        input,
        'opportunity_stage_history',
        'create',
        operationId,
        'r.id = last_insert_rowid() AND changes()=1',
        [],
      ),
      fieldCheck.guard,
    ]);
    const id = Number(results[0]!.meta.last_row_id);
    return { ...(await this.get(id, input.now)), fieldWarnings: fieldCheck.warnings };
  }

  async patch(
    input: ServiceBase & {
      id: number;
      title?: string;
      ownerAccountId?: number;
      amountCents?: number;
      amountOverrideReason?: string | null;
      expectedCloseDate?: string | null;
      winProbability?: number;
      probabilityOverrideReason?: string | null;
      parameterInfluence?: OpportunityParameterInfluence;
      currentBlocker?: string | null;
      lostReason?: string;
      nextActionSummary?: string | null;
      nextActionDueDate?: string | null;
      primaryContactId?: number | null;
      projectName?: string | null;
      projectCode?: string | null;
      fundingSource?: string | null;
      sourceLabel?: string | null;
      source?: OpportunitySource;
      remark?: string | null;
      organizationUnitId?: number;
      rowVersion: number;
    },
  ) {
    const repo = this.repo();
    const current = await repo.findById(input.id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '找不到这个销售机会。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const fieldCheck = await prepareBusinessFields(this.db, 'opportunity.update', input, current);
    const terminal = current.status !== 'open';
    const coreFieldsTouched =
      input.organizationUnitId !== undefined ||
      input.amountCents !== undefined ||
      input.amountOverrideReason !== undefined ||
      input.expectedCloseDate !== undefined ||
      input.parameterInfluence !== undefined ||
      input.source !== undefined ||
      input.winProbability !== undefined ||
      input.nextActionSummary !== undefined ||
      input.nextActionDueDate !== undefined ||
      input.primaryContactId !== undefined ||
      input.projectName !== undefined ||
      input.projectCode !== undefined ||
      input.fundingSource !== undefined ||
      input.sourceLabel !== undefined;
    if (terminal && coreFieldsTouched) {
      throw new AppError(
        'OPPORTUNITY_TERMINAL_EDIT_FORBIDDEN',
        `销售机会处于「${labelOf(OPPORTUNITY_STATUS_LABELS, current.status)}」状态，只能修改标题、负责人、备注和跟进状态`,
        { status: current.status },
      );
    }

    // Tracking status ? outcome sync (slice-06 ??3.1): saving a preset label must
    // keep status/won/lost fields consistent without bypassing the DB CHECKs.
    const nextBlocker =
      input.currentBlocker === undefined
        ? current.current_blocker
        : input.currentBlocker?.trim() || null;
    let outcomeSql = '';
    const outcomeBinds: unknown[] = [];
    if (input.currentBlocker !== undefined) {
      if (nextBlocker === TRACKING_WON) {
        if (current.status === 'lost') {
          throw new AppError(
            'OPPORTUNITY_STAGE_TRANSITION_INVALID',
            '已丢单的销售机会不能改回「已成交」，请先重新开启后续机会',
          );
        }
        if (current.status === 'on_hold') {
          throw new AppError(
            'OPPORTUNITY_STAGE_TRANSITION_INVALID',
            '暂停中的销售机会不能直接标记为已成交，请先恢复跟进',
          );
        }
        if (current.status !== 'won') {
          outcomeSql =
            ', status = ?, won_date = ?, lost_date = NULL, lost_reason = NULL, hold_reason = NULL, resume_date = NULL';
          outcomeBinds.push('won', shanghaiToday(input.now));
        }
      } else if (nextBlocker === TRACKING_LOST) {
        if (current.status === 'won') {
          throw new AppError(
            'OPPORTUNITY_STAGE_TRANSITION_INVALID',
            '已成交的销售机会不能改成「丢单」，请先重新开启后续机会',
          );
        }
        if (current.status === 'on_hold') {
          throw new AppError(
            'OPPORTUNITY_STAGE_TRANSITION_INVALID',
            '暂停中的销售机会不能直接标记为丢单，请先恢复跟进',
          );
        }
        if (current.status !== 'lost') {
          outcomeSql =
            ', status = ?, lost_date = ?, lost_reason = ?, won_date = NULL, hold_reason = NULL, resume_date = NULL';
          outcomeBinds.push('lost', shanghaiToday(input.now), input.lostReason ?? 'other');
        } else if (input.lostReason !== undefined && input.lostReason !== current.lost_reason) {
          outcomeSql = ', lost_reason = ?';
          outcomeBinds.push(input.lostReason);
        }
      } else if (terminal) {
        throw new AppError(
          'OPPORTUNITY_STAGE_TRANSITION_INVALID',
          '已成交或已丢单的销售机会只能保持「已成交/丢单」跟进状态，继续跟进请使用「重新开启后续机会」',
        );
      }
    }

    const nextOrg = input.organizationUnitId ?? current.organization_unit_id;
    if (
      input.organizationUnitId !== undefined &&
      input.organizationUnitId !== current.organization_unit_id
    ) {
      const org = await this.db
        .prepare('SELECT id FROM organization_unit WHERE id = ? AND archived_at IS NULL')
        .bind(nextOrg)
        .first<{ id: number }>();
      if (!org) {
        throw new AppError('NOT_FOUND', '所选机构不存在或已归档，请重新选择所属机构。');
      }
    }
    if (input.primaryContactId !== undefined && input.primaryContactId !== null) {
      const contact = await this.db
        .prepare('SELECT id FROM contact WHERE id = ?')
        .bind(input.primaryContactId)
        .first<{ id: number }>();
      if (!contact) {
        throw new AppError('NOT_FOUND', '所选主要联系人不存在，请重新选择。');
      }
    }

    // Amount override rules: manual amounts need a reason whenever they differ from product totals.
    const products = await repo.products(current.id);
    const productSum = sumLineAmounts(
      products.map((product) => ({
        quantity: product.quantity,
        unitPriceCents: product.estimated_unit_price_cents,
      })),
    );
    let nextAmount = input.amountCents ?? current.amount_cents;
    let nextOverrideReason =
      input.amountOverrideReason === undefined
        ? current.amount_override_reason
        : input.amountOverrideReason;
    if (products.length > 0 && input.amountOverrideReason === null) {
      // Explicitly clearing the override snaps the amount back to the product total.
      nextAmount = productSum;
      nextOverrideReason = null;
    } else if (
      products.length > 0 &&
      nextAmount !== productSum &&
      nextAmount !== current.amount_cents &&
      !nextOverrideReason
    ) {
      throw new AppError(
        'OPPORTUNITY_AMOUNT_OVERRIDE_REASON_REQUIRED',
        '金额和产品明细合计不一致，请填写原因后再保存',
      );
    }

    let nextProbability = current.win_probability;
    if (input.winProbability !== undefined) {
      nextProbability = this.validateProbability(
        current.stage as OpportunityStage,
        input.winProbability,
        input.probabilityOverrideReason ?? current.probability_override_reason,
      );
    }

    const update = this.db
      .prepare(
        `UPDATE opportunity SET
           title = ?, owner_account_id = ?, amount_cents = ?, amount_override_reason = ?,
           expected_close_date = ?, win_probability = ?, probability_override_reason = ?,
           parameter_influence = ?, current_blocker = ?, next_action_summary = ?, next_action_due_date = ?,
           primary_contact_id = ?, project_name = ?, project_code = ?, funding_source = ?,
           source_label = ?, source = ?, remark = ?, organization_unit_id = ?
           ${outcomeSql},
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
      )
      .bind(
        input.title === undefined ? current.title : input.title.trim(),
        input.ownerAccountId ?? current.owner_account_id,
        nextAmount,
        nextOverrideReason,
        input.expectedCloseDate === undefined
          ? current.expected_close_date
          : input.expectedCloseDate,
        nextProbability,
        input.probabilityOverrideReason === undefined
          ? current.probability_override_reason
          : input.probabilityOverrideReason,
        input.parameterInfluence ?? current.parameter_influence,
        nextBlocker,
        input.nextActionSummary === undefined
          ? current.next_action_summary
          : input.nextActionSummary?.trim() || null,
        input.nextActionDueDate === undefined
          ? current.next_action_due_date
          : input.nextActionDueDate,
        input.primaryContactId === undefined ? current.primary_contact_id : input.primaryContactId,
        input.projectName === undefined ? current.project_name : input.projectName?.trim() || null,
        input.projectCode === undefined ? current.project_code : input.projectCode?.trim() || null,
        input.fundingSource === undefined
          ? current.funding_source
          : input.fundingSource?.trim() || null,
        input.sourceLabel === undefined ? current.source_label : input.sourceLabel?.trim() || null,
        input.source ?? current.source,
        input.remark === undefined ? current.remark : input.remark?.trim() || null,
        nextOrg,
        ...outcomeBinds,
        input.now,
        input.id,
        input.rowVersion,
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'opportunity.update',
      entityType: 'opportunity',
      entityId: current.id,
      before: toPublic(current),
      after: opportunityStoredSnapshot(),
      reason: null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN opportunity o ON o.id = ?',
        params: [input.id],
      },
    });
    await runGuardedBatch(this.db, [
      update,
      this.db.prepare(audit.sql).bind(...audit.params),
      fieldCheck.guard,
    ]);
    return { ...(await this.get(input.id, input.now)), fieldWarnings: fieldCheck.warnings };
  }

  private relationAudit(
    input: ServiceBase,
    table: OpportunityRelation,
    action: 'create' | 'remove',
    operationId: string,
    where: string,
    params: unknown[],
  ) {
    const statement = auditStatement({
      accountId: input.actor.id,
      action: `${table}.${action}`,
      entityType: table,
      entityId: table === 'opportunity_stakeholder' ? null : { sql: 'r.id', params: [] },
      before: action === 'remove' ? opportunityRelationSnapshot(table) : undefined,
      after: action === 'create' ? opportunityRelationSnapshot(table) : undefined,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { causedByOperationId: operationId },
      rowSource: { sql: `FROM ${table} r WHERE ${where}`, params },
    });
    return this.db.prepare(statement.sql).bind(...statement.params);
  }

  private async loadOpen(id: number, rowVersion: number): Promise<OpportunityRow> {
    const row = await this.repo().findById(id);
    if (!row || row.archived_at) {
      throw new AppError('NOT_FOUND', '找不到这个销售机会。请返回列表刷新后再打开。');
    }
    if (row.row_version !== rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (row.status !== 'open') {
      throw new AppError(
        'OPPORTUNITY_STAGE_TRANSITION_INVALID',
        `销售机会目前是「${labelOf(OPPORTUNITY_STATUS_LABELS, row.status)}」，不能做这个操作。请先恢复跟进或重新开启后续机会。`,
      );
    }
    return row;
  }

  async changeStage(
    input: ServiceBase & {
      id: number;
      toStage: OpportunityStage;
      rowVersion: number;
      reason?: string;
      winProbability?: number;
      probabilityOverrideReason?: string;
    },
  ) {
    const current = await this.loadOpen(input.id, input.rowVersion);
    const fromStage = current.stage as OpportunityStage;
    if (fromStage === input.toStage) {
      throw new AppError(
        'OPPORTUNITY_STAGE_TRANSITION_INVALID',
        '已经是这个阶段了，不用再换。请刷新后查看当前阶段。',
      );
    }
    if (
      (isBackwardStageMove(fromStage, input.toStage) ||
        isLargeStageJump(fromStage, input.toStage)) &&
      !input.reason?.trim()
    ) {
      throw new AppError('VALIDATION_ERROR', '阶段回退或一次跳过多级时，请填写原因', {
        reason: '必填',
      });
    }
    const nextProbability = this.validateProbability(
      input.toStage,
      input.winProbability,
      input.probabilityOverrideReason,
    );
    const statements = [
      this.db
        .prepare(
          `UPDATE opportunity SET stage = ?, win_probability = ?, probability_override_reason = ?,
             last_meaningful_activity_at = ?, updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND status = 'open' AND archived_at IS NULL`,
        )
        .bind(
          input.toStage,
          nextProbability,
          input.probabilityOverrideReason ??
            (nextProbability === STAGE_DEFAULT_PROBABILITY[input.toStage]
              ? null
              : current.probability_override_reason),
          input.now,
          input.now,
          input.id,
          input.rowVersion,
        ),
      this.db
        .prepare(
          `INSERT INTO opportunity_stage_history (opportunity_id, from_stage, to_stage, reason, changed_by_account_id, changed_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(input.id, fromStage, input.toStage, input.reason ?? null, input.actor.id, input.now),
    ];
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'opportunity.change_stage',
      entityType: 'opportunity',
      entityId: current.id,
      before: toPublic(current),
      after: opportunityStoredSnapshot(),
      reason: input.reason ?? null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN opportunity o ON o.id = ?',
        params: [input.id],
      },
    });
    statements.splice(1, 0, this.db.prepare(audit.sql).bind(...audit.params));
    statements.push(
      this.relationAudit(
        input,
        'opportunity_stage_history',
        'create',
        audit.operationId,
        'r.id=last_insert_rowid() AND changes()=1',
        [],
      ),
    );
    const results = await runGuardedBatch(this.db, statements);
    if ((results[0]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '阶段没有改成功，请刷新后再试');
    }
    return this.get(input.id, input.now);
  }

  /**
   * Terminal/outcome transitions run as one batch: version-guarded audit first
   * (NULL action aborts the batch on guard failure), then the guarded update.
   */
  private async outcomeUpdate(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      fields: Record<string, unknown>;
      fieldSql: string;
      auditAfter: Record<string, unknown>;
    },
  ) {
    const current = await this.loadOpen(input.id, input.rowVersion);
    const statements = [
      this.db
        .prepare(
          `UPDATE opportunity SET ${input.fieldSql}, updated_at = ?, row_version = row_version + 1
            WHERE id = ? AND row_version = ? AND status = 'open' AND archived_at IS NULL`,
        )
        .bind(...Object.values(input.fields), input.now, input.id, input.rowVersion),
    ];
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: `opportunity.${String(input.auditAfter.action)}`,
      entityType: 'opportunity',
      entityId: current.id,
      before: toPublic(current),
      after: opportunityStoredSnapshot(),
      reason: null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN opportunity o ON o.id = ?',
        params: [input.id],
      },
    });
    statements.splice(1, 0, this.db.prepare(audit.sql).bind(...audit.params));
    await runGuardedBatch(this.db, statements);
    return this.get(input.id, input.now);
  }

  async win(input: ServiceBase & { id: number; rowVersion: number; wonDate: string }) {
    return this.outcomeUpdate({
      ...input,
      fields: {
        status: 'won',
        won_date: input.wonDate,
        lost_date: null,
        lost_reason: null,
        hold_reason: null,
        resume_date: null,
        current_blocker: TRACKING_WON,
        last_meaningful_activity_at: input.now,
      },
      fieldSql:
        'status = ?, won_date = ?, lost_date = ?, lost_reason = ?, hold_reason = ?, resume_date = ?, current_blocker = ?, last_meaningful_activity_at = ?',
      auditAfter: {
        action: 'win',
        status: 'won',
        wonDate: input.wonDate,
        currentBlocker: TRACKING_WON,
      },
    });
  }

  async lose(
    input: ServiceBase & { id: number; rowVersion: number; lostDate: string; lostReason: string },
  ) {
    return this.outcomeUpdate({
      ...input,
      fields: {
        status: 'lost',
        lost_date: input.lostDate,
        lost_reason: input.lostReason,
        won_date: null,
        hold_reason: null,
        resume_date: null,
        current_blocker: TRACKING_LOST,
      },
      fieldSql:
        'status = ?, lost_date = ?, lost_reason = ?, won_date = ?, hold_reason = ?, resume_date = ?, current_blocker = ?',
      auditAfter: {
        action: 'lose',
        status: 'lost',
        lostReason: input.lostReason,
        lostDate: input.lostDate,
        currentBlocker: TRACKING_LOST,
      },
    });
  }

  async hold(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      holdReason: string;
      resumeDate?: string | null;
    },
  ) {
    return this.outcomeUpdate({
      ...input,
      fields: {
        status: 'on_hold',
        hold_reason: input.holdReason.trim(),
        resume_date: input.resumeDate ?? null,
        won_date: null,
        lost_date: null,
        lost_reason: null,
      },
      fieldSql:
        'status = ?, hold_reason = ?, resume_date = ?, won_date = ?, lost_date = ?, lost_reason = ?',
      auditAfter: { action: 'hold', status: 'on_hold', resumeDate: input.resumeDate ?? null },
    });
  }

  async resume(input: ServiceBase & { id: number; rowVersion: number }) {
    const current = await this.repo().findById(input.id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '找不到这个销售机会。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (current.status !== 'on_hold') {
      throw new AppError(
        'OPPORTUNITY_STAGE_TRANSITION_INVALID',
        '只有暂停中的销售机会可以恢复。请刷新后查看当前状态。',
      );
    }
    const statements = [
      this.db
        .prepare(
          `UPDATE opportunity SET status = 'open', hold_reason = NULL, resume_date = NULL,
             current_blocker = CASE
               WHEN current_blocker IN ('已成交', '丢单') OR current_blocker IS NULL OR current_blocker = ''
               THEN '跟进中' ELSE current_blocker END,
             updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND status = 'on_hold' AND archived_at IS NULL`,
        )
        .bind(input.now, input.id, input.rowVersion),
    ];
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'opportunity.resume',
      entityType: 'opportunity',
      entityId: current.id,
      before: toPublic(current),
      after: opportunityStoredSnapshot(),
      reason: null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN opportunity o ON o.id = ?',
        params: [input.id],
      },
    });
    statements.splice(1, 0, this.db.prepare(audit.sql).bind(...audit.params));
    await runGuardedBatch(this.db, statements);
    return this.get(input.id, input.now);
  }

  async reopen(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      reason: string;
      title?: string;
      expectedCloseDate?: string | null;
      nextActionSummary?: string | null;
      nextActionDueDate?: string | null;
    },
  ) {
    const original = await this.repo().findById(input.id);
    if (!original) {
      throw new AppError('NOT_FOUND', '找不到原来的销售机会。请刷新后再试。');
    }
    if (original.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (original.status !== 'won' && original.status !== 'lost') {
      throw new AppError(
        'OPPORTUNITY_STAGE_TRANSITION_INVALID',
        '只有已成交或已丢单的销售机会可以重新开启后续机会。请刷新后查看当前状态。',
      );
    }
    const fieldCheck = await prepareBusinessFields(this.db, 'opportunity.create', input);
    const newTitle = (input.title ?? `${original.title}（后续机会）`).trim();
    const insertNew = this.db
      .prepare(
        `INSERT INTO opportunity (
           previous_opportunity_id, organization_unit_id, primary_contact_id, title,
           owner_account_id, status, stage, amount_cents, win_probability, parameter_influence,
           project_name, project_code, funding_source, source_label,
           source, remark, created_at, updated_at, expected_close_date, next_action_summary, next_action_due_date
         ) VALUES (?, ?, ?, ?, ?, 'open', 'lead', 0, 5, 'none', ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
      )
      .bind(
        original.id,
        original.organization_unit_id,
        original.primary_contact_id,
        newTitle,
        original.owner_account_id,
        original.project_name,
        original.project_code,
        original.funding_source,
        original.source_label,
        original.source,
        input.now,
        input.now,
        input.expectedCloseDate ?? null,
        input.nextActionSummary?.trim() || null,
        input.nextActionDueDate ?? null,
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'opportunity.reopen',
      entityType: 'opportunity',
      entityId: { sql: 'o.id', params: [] },
      after: opportunityStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'opportunity', id: original.id, expectedRowVersion: input.rowVersion }],
      requireCondition: {
        sql: "changes() = 1 AND EXISTS (SELECT 1 FROM opportunity WHERE id = ? AND status IN ('won','lost'))",
        params: [original.id],
      },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN opportunity o ON o.id = last_insert_rowid()',
        params: [],
      },
    });
    const historyInsert = this.db
      .prepare(
        `INSERT INTO opportunity_stage_history (opportunity_id, from_stage, to_stage, reason, changed_by_account_id, changed_at)
      VALUES ((SELECT entity_id FROM audit_log WHERE id = last_insert_rowid() AND action = 'opportunity.reopen'), NULL, 'lead', ?, ?, ?)`,
      )
      .bind(input.reason, input.actor.id, input.now);
    const results = await runGuardedBatch(this.db, [
      insertNew,
      this.db.prepare(audit.sql).bind(...audit.params),
      historyInsert,
      this.relationAudit(
        input,
        'opportunity_stage_history',
        'create',
        audit.operationId,
        'r.id=last_insert_rowid() AND changes()=1',
        [],
      ),
      fieldCheck.guard,
    ]);
    const newId = Number(results[0]!.meta.last_row_id);
    return { ...(await this.get(newId, input.now)), fieldWarnings: fieldCheck.warnings };
  }

  async archive(
    input: ServiceBase & { id: number; rowVersion: number; restore: boolean; reason: string },
  ) {
    const current = await this.repo().findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个销售机会。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const update = this.db
      .prepare(
        `UPDATE opportunity SET archived_at = ?, archived_by_account_id = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        input.restore ? null : input.now,
        input.restore ? null : input.actor.id,
        input.now,
        input.id,
        input.rowVersion,
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: input.restore ? 'opportunity.restore' : 'opportunity.archive',
      entityType: 'opportunity',
      entityId: current.id,
      before: toPublic(current),
      after: opportunityStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN opportunity o ON o.id = ?',
        params: [input.id],
      },
    });
    await runGuardedBatch(this.db, [update, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.get(input.id, input.now);
  }

  async replaceProducts(
    input: ServiceBase & {
      id: number;
      items: Array<{
        productId: number;
        quantity: number;
        estimatedUnitPriceCents: number;
        solutionRole?: string | null;
        remark?: string | null;
      }>;
      rowVersion: number;
    },
  ) {
    const current = await this.repo().findById(input.id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '找不到这个销售机会。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const seen = new Set<number>();
    for (const item of input.items) {
      if (seen.has(item.productId)) {
        throw new AppError(
          'OPPORTUNITY_PRODUCT_DUPLICATE',
          '产品方案里有重复产品，请去掉重复项后再保存',
        );
      }
      seen.add(item.productId);
      const product = await this.db
        .prepare('SELECT is_active FROM product WHERE id = ?')
        .bind(item.productId)
        .first<{ is_active: number }>();
      if (!product || product.is_active !== 1) {
        throw new AppError('VALIDATION_ERROR', '所选产品不存在或已停用，请从产品目录重新选择', {
          items: String(item.productId),
        });
      }
    }
    const newTotal = sumLineAmounts(
      input.items.map((item) => ({
        quantity: item.quantity,
        unitPriceCents: item.estimatedUnitPriceCents,
      })),
    );
    // Amount follows the replacement unless an explicit override stays in place.
    const keepManual = current.amount_override_reason !== null;
    const nextAmount = keepManual ? current.amount_cents : newTotal;
    const operationId = crypto.randomUUID();
    const statements: D1PreparedStatement[] = [
      this.relationAudit(
        input,
        'opportunity_product',
        'remove',
        operationId,
        'r.opportunity_id = ?',
        [input.id],
      ),
      this.db.prepare('DELETE FROM opportunity_product WHERE opportunity_id = ?').bind(input.id),
    ];
    for (const item of input.items) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO opportunity_product (opportunity_id, product_id, quantity, estimated_unit_price_cents, solution_role, remark, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            input.id,
            item.productId,
            item.quantity,
            item.estimatedUnitPriceCents,
            item.solutionRole ?? null,
            item.remark ?? null,
            input.now,
            input.now,
          ),
      );
      statements.push(
        this.relationAudit(
          input,
          'opportunity_product',
          'create',
          operationId,
          'r.id = last_insert_rowid() AND changes() = 1',
          [],
        ),
      );
    }
    statements.push(
      this.db
        .prepare(
          `UPDATE opportunity SET amount_cents = ?, updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ?`,
        )
        .bind(nextAmount, input.now, input.id, input.rowVersion),
    );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'opportunity.products',
      entityType: 'opportunity',
      entityId: input.id,
      before: { amountCents: current.amount_cents, rowVersion: current.row_version },
      after: { amountCents: nextAmount, rowVersion: current.row_version + 1 },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { operationId },
      requireCondition: {
        sql: `EXISTS (SELECT 1 FROM opportunity WHERE id = ? AND archived_at IS NULL) AND NOT EXISTS (SELECT 1 FROM json_each(?) requested WHERE NOT EXISTS (SELECT 1 FROM product WHERE id=requested.value AND is_active=1))`,
        params: [input.id, JSON.stringify(input.items.map((item) => item.productId))],
      },
      guards: [{ table: 'opportunity', id: input.id, expectedRowVersion: input.rowVersion }],
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    const results = await runGuardedBatch(this.db, statements);
    if ((results[statements.length - 1]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '产品方案没有保存成功，请刷新后再试');
    }
    return this.get(input.id, input.now);
  }

  async replaceStakeholders(
    input: ServiceBase & {
      id: number;
      items: Array<{
        contactId: number;
        roles: string[];
        influenceLevel?: string;
        attitude?: string;
        remark?: string | null;
      }>;
      rowVersion: number;
    },
  ) {
    const current = await this.repo().findById(input.id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '找不到这个销售机会。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    for (const item of input.items) {
      const contact = await this.db
        .prepare('SELECT id FROM contact WHERE id = ? AND archived_at IS NULL')
        .bind(item.contactId)
        .first<{ id: number }>();
      if (!contact) {
        throw new AppError('NOT_FOUND', '所选联系人不存在，请重新选择相关人员');
      }
    }
    const operationId = crypto.randomUUID();
    const statements: D1PreparedStatement[] = [
      this.relationAudit(
        input,
        'opportunity_stakeholder',
        'remove',
        operationId,
        'r.opportunity_id = ?',
        [input.id],
      ),
      this.db
        .prepare('DELETE FROM opportunity_stakeholder WHERE opportunity_id = ?')
        .bind(input.id),
    ];
    for (const item of input.items) {
      for (const role of [...new Set(item.roles)]) {
        statements.push(
          this.db
            .prepare(
              `INSERT INTO opportunity_stakeholder (opportunity_id, contact_id, role, influence_level, attitude, remark, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              input.id,
              item.contactId,
              role,
              item.influenceLevel ?? 'unknown',
              item.attitude ?? 'unknown',
              item.remark ?? null,
              input.now,
              input.now,
            ),
        );
        statements.push(
          this.relationAudit(
            input,
            'opportunity_stakeholder',
            'create',
            operationId,
            'r.opportunity_id = ? AND r.contact_id = ? AND r.role = ? AND changes() = 1',
            [input.id, item.contactId, role],
          ),
        );
      }
    }
    statements.push(
      this.db
        .prepare(
          'UPDATE opportunity SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?',
        )
        .bind(input.now, input.id, input.rowVersion),
    );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'opportunity.stakeholders',
      entityType: 'opportunity',
      entityId: input.id,
      before: { rowVersion: current.row_version },
      after: { rowVersion: current.row_version + 1 },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { operationId },
      requireCondition: {
        sql: `EXISTS (SELECT 1 FROM opportunity WHERE id = ? AND archived_at IS NULL) AND NOT EXISTS (SELECT 1 FROM json_each(?) requested WHERE NOT EXISTS (SELECT 1 FROM contact WHERE id=requested.value AND archived_at IS NULL))`,
        params: [input.id, JSON.stringify(input.items.map((item) => item.contactId))],
      },
      guards: [{ table: 'opportunity', id: input.id, expectedRowVersion: input.rowVersion }],
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    const results = await runGuardedBatch(this.db, statements);
    if ((results[statements.length - 1]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '相关人员没有保存成功，请刷新后再试');
    }
    return this.get(input.id, input.now);
  }

  async addCompetitor(
    input: ServiceBase & {
      id: number;
      competitorName: string;
      productText?: string | null;
      status?: string;
      strengths?: string | null;
      weaknesses?: string | null;
      remark?: string | null;
    },
  ) {
    const current = await this.repo().findById(input.id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '找不到这个销售机会。请返回列表刷新后再打开。');
    }
    const insert = this.db
      .prepare(
        `INSERT INTO opportunity_competitor (opportunity_id, competitor_name, product_text, status, strengths, weaknesses, remark, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM opportunity WHERE id = ? AND archived_at IS NULL)`,
      )
      .bind(
        input.id,
        input.competitorName.trim(),
        input.productText ?? null,
        input.status ?? 'active',
        input.strengths ?? null,
        input.weaknesses ?? null,
        input.remark ?? null,
        input.now,
        input.now,
        input.id,
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'opportunity_competitor.create',
      entityType: 'opportunity_competitor',
      entityId: { sql: 'r.id', params: [] },
      after: opportunityRelationSnapshot('opportunity_competitor'),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes()=1', params: [] },
      metadata: { affectedEntities: [{ entityType: 'opportunity', entityId: input.id }] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN opportunity_competitor r ON r.id=last_insert_rowid()',
        params: [],
      },
    });
    await runGuardedBatch(this.db, [insert, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.get(input.id, input.now);
  }

  async patchCompetitor(
    input: ServiceBase & {
      id: number;
      competitorId: number;
      competitorName?: string;
      productText?: string | null;
      status?: string;
      strengths?: string | null;
      weaknesses?: string | null;
      remark?: string | null;
    },
  ) {
    const existing = await this.db
      .prepare('SELECT * FROM opportunity_competitor WHERE id = ? AND opportunity_id = ?')
      .bind(input.competitorId, input.id)
      .first<CompetitorRow>();
    if (!existing) {
      throw new AppError('NOT_FOUND', '找不到这条竞品记录。请刷新后再试。');
    }
    const update = this.db
      .prepare(
        `UPDATE opportunity_competitor SET competitor_name = ?, product_text = ?, status = ?,
           strengths = ?, weaknesses = ?, remark = ?, updated_at = ?
         WHERE id = ? AND opportunity_id = ? AND competitor_name IS ? AND product_text IS ? AND status IS ? AND strengths IS ? AND weaknesses IS ? AND remark IS ? AND EXISTS(SELECT 1 FROM opportunity WHERE id = ? AND archived_at IS NULL)`,
      )
      .bind(
        input.competitorName ?? existing.competitor_name,
        input.productText === undefined ? existing.product_text : input.productText,
        input.status ?? existing.status,
        input.strengths === undefined ? existing.strengths : input.strengths,
        input.weaknesses === undefined ? existing.weaknesses : input.weaknesses,
        input.remark === undefined ? existing.remark : input.remark,
        input.now,
        input.competitorId,
        input.id,
        existing.competitor_name,
        existing.product_text,
        existing.status,
        existing.strengths,
        existing.weaknesses,
        existing.remark,
        input.id,
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'opportunity_competitor.update',
      entityType: 'opportunity_competitor',
      entityId: input.competitorId,
      before: toPublicCompetitor(existing),
      after: opportunityRelationSnapshot('opportunity_competitor'),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes()=1', params: [] },
      metadata: { affectedEntities: [{ entityType: 'opportunity', entityId: input.id }] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN opportunity_competitor r ON r.id=?',
        params: [input.competitorId],
      },
    });
    await runGuardedBatch(this.db, [update, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.get(input.id, input.now);
  }

  async deleteCompetitor(input: ServiceBase & { id: number; competitorId: number }) {
    const existing = await this.db
      .prepare('SELECT * FROM opportunity_competitor WHERE id = ? AND opportunity_id = ?')
      .bind(input.competitorId, input.id)
      .first<CompetitorRow>();
    if (!existing) {
      throw new AppError('NOT_FOUND', '找不到这条竞品记录。请刷新后再试。');
    }
    const deleteAudit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'opportunity_competitor.remove',
      entityType: 'opportunity_competitor',
      entityId: input.competitorId,
      before: opportunityRelationSnapshot('opportunity_competitor'),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: {
        sql: 'r.opportunity_id = ? AND r.competitor_name IS ? AND r.product_text IS ? AND r.status IS ? AND r.strengths IS ? AND r.weaknesses IS ? AND r.remark IS ? AND EXISTS(SELECT 1 FROM opportunity WHERE id = ? AND archived_at IS NULL)',
        params: [
          input.id,
          existing.competitor_name,
          existing.product_text,
          existing.status,
          existing.strengths,
          existing.weaknesses,
          existing.remark,
          input.id,
        ],
      },
      metadata: { affectedEntities: [{ entityType: 'opportunity', entityId: input.id }] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN opportunity_competitor r ON r.id=?',
        params: [input.competitorId],
      },
    });
    await runGuardedBatch(this.db, [
      this.db.prepare(deleteAudit.sql).bind(...deleteAudit.params),
      this.db
        .prepare('DELETE FROM opportunity_competitor WHERE id=? AND opportunity_id=?')
        .bind(input.competitorId, input.id),
    ]);
    return this.get(input.id, input.now);
  }

  async stageHistory(id: number) {
    return this.repo().stageHistory(id);
  }
}
