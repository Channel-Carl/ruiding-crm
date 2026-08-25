import type {
  NeedBudgetStatus,
  NeedFulfillmentResult,
  NeedProcurementMethod,
  NeedStatus,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { auditStatement, guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import type { AccountRow } from '../../db/repositories/account.repository';
import { ResearchProjectRepository } from '../../db/repositories/research-project.repository';
import {
  needSortColumn,
  ProcurementNeedRepository,
  type ProcurementNeedRow,
} from '../../db/repositories/procurement-need.repository';

const FULFILLABLE: readonly NeedStatus[] = ['identified', 'validating', 'active'];

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function toPublicProcurementNeed(row: ProcurementNeedRow) {
  return {
    id: row.id,
    researchProjectId: row.research_project_id,
    organizationUnitId: row.organization_unit_id,
    primaryContactId: row.primary_contact_id,
    title: row.title,
    researchPurpose: row.research_purpose,
    technicalRequirements: row.technical_requirements,
    budgetSource: row.budget_source,
    budgetStatus: row.budget_status as NeedBudgetStatus,
    budgetCents: row.budget_cents,
    budgetExpectedDate: row.budget_expected_date,
    expectedPurchaseDate: row.expected_purchase_date,
    procurementMethod: row.procurement_method as NeedProcurementMethod,
    status: row.status as NeedStatus,
    fulfillmentResult: row.fulfillment_result as NeedFulfillmentResult | null,
    fulfilledDate: row.fulfilled_date,
    currentBlocker: row.current_blocker,
    ownerAccountId: row.owner_account_id,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

interface ServiceInputBase {
  actor: AccountRow;
  now: string;
  requestId: string;
  ipHash: string | null;
}

type NeedCreateInput = ServiceInputBase & {
  researchProjectId?: number | null;
  organizationUnitId: number;
  primaryContactId?: number | null;
  title: string;
  researchPurpose?: string | null;
  technicalRequirements?: string | null;
  budgetSource?: string | null;
  budgetStatus?: NeedBudgetStatus;
  budgetCents?: number | null;
  budgetExpectedDate?: string | null;
  expectedPurchaseDate?: string | null;
  procurementMethod?: NeedProcurementMethod;
  ownerAccountId?: number;
};

type NeedPatchInput = ServiceInputBase & {
  id: number;
  researchProjectId?: number | null;
  primaryContactId?: number | null;
  title?: string;
  researchPurpose?: string | null;
  technicalRequirements?: string | null;
  budgetSource?: string | null;
  budgetStatus?: NeedBudgetStatus;
  budgetCents?: number | null;
  budgetExpectedDate?: string | null;
  expectedPurchaseDate?: string | null;
  procurementMethod?: NeedProcurementMethod;
  currentBlocker?: string | null;
  rowVersion: number;
};

export class ProcurementNeedService {
  constructor(private readonly db: D1Database) {}

  private repo(): ProcurementNeedRepository {
    return new ProcurementNeedRepository(this.db);
  }

  async get(id: number) {
    const repo = this.repo();
    const row = await repo.findById(id);
    if (!row) {
      throw new AppError('NOT_FOUND', '采购需求不存在');
    }
    const [topicIds, opportunityCount, openOpportunityCount, activityCount] = await Promise.all([
      repo.topicIds(id),
      repo.countOpportunities(id, false),
      repo.countOpportunities(id, true),
      repo.countActivities(id),
    ]);
    const warnings = await this.contactWarnings(row);
    const names = await this.loadDisplayNames(row);
    return {
      ...toPublicProcurementNeed(row),
      topicIds,
      organizationName: names.organizationName,
      projectName: names.projectName,
      primaryContactName: names.primaryContactName,
      opportunityCount,
      openOpportunityCount,
      activityCount,
      warnings,
    };
  }

  private async loadDisplayNames(row: ProcurementNeedRow) {
    const [orgRow, projectRow, contactRow] = await Promise.all([
      this.db
        .prepare('SELECT name FROM organization_unit WHERE id = ?')
        .bind(row.organization_unit_id)
        .first<{ name: string }>(),
      row.research_project_id
        ? this.db
            .prepare('SELECT name FROM research_project WHERE id = ?')
            .bind(row.research_project_id)
            .first<{ name: string }>()
        : Promise.resolve(null),
      row.primary_contact_id
        ? this.db
            .prepare('SELECT name FROM contact WHERE id = ?')
            .bind(row.primary_contact_id)
            .first<{ name: string }>()
        : Promise.resolve(null),
    ]);
    return {
      organizationName: orgRow?.name ?? '',
      projectName: projectRow?.name ?? null,
      primaryContactName: contactRow?.name ?? null,
    };
  }

  /** Data-quality warnings for the primary contact affiliation; never blocks saving. */
  private async contactWarnings(row: {
    primary_contact_id: number | null;
    organization_unit_id: number;
  }): Promise<string[]> {
    if (!row.primary_contact_id) {
      return [];
    }
    const inTree = await this.repo().contactHasAffiliationInTree(
      row.primary_contact_id,
      row.organization_unit_id,
    );
    if (inTree) {
      return [];
    }
    return ['主要联系人在需求组织树内没有当前任职，请核实'];
  }

  /** Validates the need org sits inside the project org subtree; returns NEED_ORGANIZATION_MISMATCH otherwise. */
  private async assertProjectOrgRelation(needOrgId: number, projectId: number): Promise<void> {
    const project = await new ResearchProjectRepository(this.db).findById(projectId);
    if (!project) {
      throw new AppError('NOT_FOUND', '关联科研项目不存在');
    }
    const ok = await this.repo().isSameOrDescendant(project.organization_unit_id, needOrgId);
    if (!ok) {
      throw new AppError('NEED_ORGANIZATION_MISMATCH', '需求组织必须与项目组织一致或属于其下级组织');
    }
  }

  async list(input: {
    q?: string;
    organizationUnitId?: number;
    ownerAccountId?: number;
    status?: NeedStatus;
    topicId?: number;
    budgetStatus?: NeedBudgetStatus;
    procurementMethod?: NeedProcurementMethod;
    purchaseDateFrom?: string;
    purchaseDateTo?: string;
    archived?: boolean;
    sort?: string;
    page: number;
    pageSize: number;
  }) {
    const q = input.q ? escapeLike(input.q.trim()) : undefined;
    const { rows, total } = await this.repo().list({
      q,
      organizationUnitId: input.organizationUnitId,
      ownerAccountId: input.ownerAccountId,
      status: input.status,
      topicId: input.topicId,
      budgetStatus: input.budgetStatus,
      procurementMethod: input.procurementMethod,
      purchaseDateFrom: input.purchaseDateFrom,
      purchaseDateTo: input.purchaseDateTo,
      archived: input.archived ?? false,
      sortColumn: needSortColumn(input.sort),
      page: input.page,
      pageSize: input.pageSize,
    });
    return {
      items: rows.map(toPublicProcurementNeed),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  async create(input: NeedCreateInput) {
    const org = await this.db
      .prepare('SELECT id, name FROM organization_unit WHERE id = ? AND archived_at IS NULL')
      .bind(input.organizationUnitId)
      .first<{ id: number; name: string }>();
    if (!org) {
      throw new AppError('NOT_FOUND', '组织节点不存在或已归档');
    }
    if (input.researchProjectId) {
      await this.assertProjectOrgRelation(input.organizationUnitId, input.researchProjectId);
    }
    const result = await this.db
      .prepare(
        `INSERT INTO procurement_need (
           research_project_id, organization_unit_id, primary_contact_id, title,
           research_purpose, technical_requirements, budget_source, budget_status,
           budget_cents, budget_expected_date, expected_purchase_date, procurement_method,
           status, current_blocker, owner_account_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.researchProjectId ?? null,
        input.organizationUnitId,
        input.primaryContactId ?? null,
        input.title.trim(),
        input.researchPurpose?.trim() || null,
        input.technicalRequirements?.trim() || null,
        input.budgetSource?.trim() || null,
        input.budgetStatus ?? 'unknown',
        input.budgetCents ?? null,
        input.budgetExpectedDate ?? null,
        input.expectedPurchaseDate ?? null,
        input.procurementMethod ?? 'undecided',
        'identified',
        null,
        input.ownerAccountId ?? input.actor.id,
        input.now,
        input.now,
      )
      .run();
    const id = Number(result.meta.last_row_id);
    await this.writeAudit({
      actor: input.actor,
      action: 'procurement_need.create',
      entityId: id,
      after: { title: input.title.trim(), organizationUnitId: input.organizationUnitId },
      reason: null,
      now: input.now,
      requestId: input.requestId,
      ipHash: input.ipHash,
    });
    const created = await this.get(id);
    return { ...created, warnings: await this.contactWarnings({ primary_contact_id: created.primaryContactId, organization_unit_id: created.organizationUnitId }) };
  }

  private async writeAudit(input: {
    actor: AccountRow;
    action: string;
    entityId: number;
    before?: unknown;
    after?: unknown;
    reason: string | null;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const statement = auditStatement({
      accountId: input.actor.id,
      action: input.action,
      entityType: 'procurement_need',
      entityId: input.entityId,
      before: input.before,
      after: input.after,
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db.prepare(statement.sql).bind(...statement.params).run();
  }

  async patch(input: NeedPatchInput) {
    const repo = this.repo();
    const current = await repo.findById(input.id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '采购需求不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (current.status === 'fulfilled') {
      // Fulfilled needs may only refresh descriptive fields, not project/org/budget facts.
      const forbidden = [
        input.researchProjectId !== undefined && input.researchProjectId !== current.research_project_id,
        input.budgetCents !== undefined && input.budgetCents !== current.budget_cents,
        input.budgetStatus !== undefined && input.budgetStatus !== current.budget_status,
      ].some(Boolean);
      if (forbidden) {
        throw new AppError('NEED_STATUS_TRANSITION_INVALID', '已完结需求不能修改项目归属和预算信息，请先执行 reopen');
      }
    }
    const nextProjectId =
      input.researchProjectId === undefined ? current.research_project_id : input.researchProjectId;
    const nextOrgId =
      current.organization_unit_id; // org is fixed at creation per physical model semantics
    if (nextProjectId) {
      await this.assertProjectOrgRelation(nextOrgId, nextProjectId);
    }
    const updateResult = await this.db
      .prepare(
        `UPDATE procurement_need SET
           research_project_id = ?, primary_contact_id = ?, title = ?, research_purpose = ?,
           technical_requirements = ?, budget_source = ?, budget_status = ?, budget_cents = ?,
           budget_expected_date = ?, expected_purchase_date = ?, procurement_method = ?,
           current_blocker = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
      )
      .bind(
        nextProjectId,
        input.primaryContactId === undefined ? current.primary_contact_id : input.primaryContactId,
        input.title === undefined ? current.title : input.title.trim(),
        input.researchPurpose === undefined
          ? current.research_purpose
          : input.researchPurpose?.trim() || null,
        input.technicalRequirements === undefined
          ? current.technical_requirements
          : input.technicalRequirements?.trim() || null,
        input.budgetSource === undefined ? current.budget_source : input.budgetSource?.trim() || null,
        input.budgetStatus ?? current.budget_status,
        input.budgetCents === undefined ? current.budget_cents : input.budgetCents,
        input.budgetExpectedDate === undefined
          ? current.budget_expected_date
          : input.budgetExpectedDate,
        input.expectedPurchaseDate === undefined
          ? current.expected_purchase_date
          : input.expectedPurchaseDate,
        input.procurementMethod ?? current.procurement_method,
        input.currentBlocker === undefined
          ? current.current_blocker
          : input.currentBlocker?.trim() || null,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();
    if ((updateResult.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    await this.writeAudit({
      actor: input.actor,
      action: 'procurement_need.update',
      entityId: current.id,
      before: {
        title: current.title,
        budgetCents: current.budget_cents,
        budgetStatus: current.budget_status,
        expectedPurchaseDate: current.expected_purchase_date,
      },
      after: {
        title: input.title === undefined ? current.title : input.title.trim(),
        budgetCents: input.budgetCents === undefined ? current.budget_cents : input.budgetCents,
        budgetStatus: input.budgetStatus ?? current.budget_status,
        expectedPurchaseDate:
          input.expectedPurchaseDate === undefined
            ? current.expected_purchase_date
            : input.expectedPurchaseDate,
      },
      reason: null,
      now: input.now,
      requestId: input.requestId,
      ipHash: input.ipHash,
    });
    return this.get(input.id);
  }

  async fulfill(input: {
    actor: AccountRow;
    id: number;
    fulfillmentResult: NeedFulfillmentResult;
    fulfilledDate: string;
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = this.repo();
    const current = await repo.findById(input.id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '采购需求不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (!FULFILLABLE.includes(current.status as NeedStatus)) {
      throw new AppError('NEED_STATUS_TRANSITION_INVALID', `需求状态 ${current.status} 不能标记为已完结`);
    }
    const statements = [
      this.db
        .prepare(
          `UPDATE procurement_need SET status = 'fulfilled', fulfillment_result = ?, fulfilled_date = ?,
             updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
        )
        .bind(input.fulfillmentResult, input.fulfilledDate, input.now, input.id, input.rowVersion),
    ];
    const audit = auditStatement({
      accountId: input.actor.id,
      action: 'procurement_need.fulfill',
      entityType: 'procurement_need',
      entityId: current.id,
      before: { status: current.status },
      after: { status: 'fulfilled', fulfillmentResult: input.fulfillmentResult, fulfilledDate: input.fulfilledDate },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    const results = await this.db.batch(statements);
    if ((results[statements.length - 1]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '完结操作未能生效');
    }
    return this.get(input.id);
  }

  async reopen(input: {
    actor: AccountRow;
    id: number;
    rowVersion: number;
    reason: string;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = this.repo();
    const current = await repo.findById(input.id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '采购需求不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (current.status !== 'fulfilled') {
      throw new AppError('NEED_STATUS_TRANSITION_INVALID', '只有已完结需求可以重新打开');
    }
    const statements = [
      this.db
        .prepare(
          `UPDATE procurement_need SET status = 'active', fulfillment_result = NULL, fulfilled_date = NULL,
             updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
        )
        .bind(input.now, input.id, input.rowVersion),
    ];
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'procurement_need.reopen',
      entityType: 'procurement_need',
      entityId: current.id,
      before: { status: 'fulfilled', fulfillmentResult: current.fulfillment_result },
      after: { status: 'active' },
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'procurement_need', id: current.id, expectedRowVersion: input.rowVersion }],
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    await this.db.batch(statements);
    return this.get(input.id);
  }

  async cancel(input: {
    actor: AccountRow;
    id: number;
    rowVersion: number;
    reason: string;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = this.repo();
    const current = await repo.findById(input.id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '采购需求不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (current.status === 'cancelled') {
      throw new AppError('NEED_STATUS_TRANSITION_INVALID', '需求已经是取消状态');
    }
    const statements = [
      this.db
        .prepare(
          `UPDATE procurement_need SET status = 'cancelled', fulfillment_result = NULL, fulfilled_date = NULL,
             updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
        )
        .bind(input.now, input.id, input.rowVersion),
    ];
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'procurement_need.cancel',
      entityType: 'procurement_need',
      entityId: current.id,
      before: { status: current.status, fulfillmentResult: current.fulfillment_result },
      after: { status: 'cancelled' },
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'procurement_need', id: current.id, expectedRowVersion: input.rowVersion }],
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    await this.db.batch(statements);
    return this.get(input.id);
  }

  async replaceTopics(input: {
    actor: AccountRow;
    id: number;
    topicIds: number[];
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = this.repo();
    const current = await repo.findById(input.id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '采购需求不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const uniqueIds = [...new Set(input.topicIds)];
    for (const topicId of uniqueIds) {
      const topic = await this.db
        .prepare('SELECT is_active FROM research_topic WHERE id = ?')
        .bind(topicId)
        .first<{ is_active: number }>();
      if (!topic || topic.is_active !== 1) {
        throw new AppError('VALIDATION_ERROR', `研究方向 ${topicId} 不存在或已停用`, {
          topicIds: String(topicId),
        });
      }
    }
    const statements: D1PreparedStatement[] = [
      this.db.prepare('DELETE FROM procurement_need_topic WHERE procurement_need_id = ?').bind(input.id),
    ];
    for (const topicId of uniqueIds) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO procurement_need_topic (procurement_need_id, research_topic_id, created_at, created_by_account_id)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(input.id, topicId, input.now, input.actor.id),
      );
    }
    statements.push(
      this.db
        .prepare(
          'UPDATE procurement_need SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?',
        )
        .bind(input.now, input.id, input.rowVersion),
    );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'procurement_need.topics',
      entityType: 'procurement_need',
      entityId: input.id,
      after: { topicIds: uniqueIds },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'procurement_need', id: input.id, expectedRowVersion: input.rowVersion }],
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    let results: Array<{ meta: { changes?: number } }>;
    try {
      results = await this.db.batch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('FOREIGN KEY constraint failed')) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw error;
    }
    if ((results[statements.length - 1]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '研究方向替换未能生效');
    }
    return this.get(input.id);
  }

  async archive(input: {
    actor: AccountRow;
    id: number;
    rowVersion: number;
    restore: boolean;
    reason: string;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = this.repo();
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '采购需求不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (!input.restore) {
      const activeOpps = await repo.countOpportunities(input.id, true);
      if (activeOpps > 0) {
        throw new AppError('NEED_HAS_ACTIVE_OPPORTUNITIES', `需求仍有 ${activeOpps} 个进行中商机，不能归档`, {
          opportunityCount: String(activeOpps),
        });
      }
    }
    const result = await this.db
      .prepare(
        `UPDATE procurement_need SET
           archived_at = ?, archived_by_account_id = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        input.restore ? null : input.now,
        input.restore ? null : input.actor.id,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    await this.writeAudit({
      actor: input.actor,
      action: input.restore ? 'procurement_need.restore' : 'procurement_need.archive',
      entityId: current.id,
      before: { archivedAt: current.archived_at },
      after: { archivedAt: input.restore ? null : input.now },
      reason: input.reason,
      now: input.now,
      requestId: input.requestId,
      ipHash: input.ipHash,
    });
    return this.get(input.id);
  }
}
