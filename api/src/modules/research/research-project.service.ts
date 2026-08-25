import type { ResearchProjectStatus, ResearchProjectType } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { auditStatement, guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  projectSortColumn,
  ResearchProjectRepository,
  type ResearchProjectRow,
} from '../../db/repositories/research-project.repository';
import { ProcurementNeedRepository } from '../../db/repositories/procurement-need.repository';

const STATUS_CHAIN: readonly ResearchProjectStatus[] = [
  'planning',
  'applying',
  'approved',
  'active',
  'completed',
];

export function assertAdjacentProjectTransition(
  from: ResearchProjectStatus,
  to: ResearchProjectStatus,
): void {
  if (from === to) {
    return;
  }
  const fromIndex = STATUS_CHAIN.indexOf(from);
  const toIndex = STATUS_CHAIN.indexOf(to);
  if (fromIndex === -1 || toIndex === -1 || Math.abs(toIndex - fromIndex) !== 1) {
    throw new AppError('PROJECT_STATUS_TRANSITION_INVALID', `项目状态不允许从 ${from} 直接变更为 ${to}`);
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function toPublicResearchProject(row: ResearchProjectRow) {
  return {
    id: row.id,
    organizationUnitId: row.organization_unit_id,
    leaderContactId: row.leader_contact_id,
    name: row.name,
    projectType: row.project_type as ResearchProjectType,
    fundingSource: row.funding_source,
    projectCode: row.project_code,
    status: row.status as ResearchProjectStatus,
    budgetCents: row.budget_cents,
    startDate: row.start_date,
    endDate: row.end_date,
    ownerAccountId: row.owner_account_id,
    description: row.description,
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

type ProjectCreateInput = ServiceInputBase & {
  organizationUnitId: number;
  leaderContactId?: number | null;
  name: string;
  projectType: ResearchProjectType;
  fundingSource?: string | null;
  projectCode?: string | null;
  status?: ResearchProjectStatus;
  budgetCents?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  ownerAccountId?: number;
  description?: string | null;
};

type ProjectPatchInput = ServiceInputBase & {
  id: number;
  organizationUnitId?: number;
  leaderContactId?: number | null;
  name?: string;
  projectType?: ResearchProjectType;
  fundingSource?: string | null;
  projectCode?: string | null;
  status?: ResearchProjectStatus;
  budgetCents?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  ownerAccountId?: number;
  description?: string | null;
  reason?: string;
  rowVersion: number;
};

export class ResearchProjectService {
  constructor(private readonly db: D1Database) {}

  private repo(): ResearchProjectRepository {
    return new ResearchProjectRepository(this.db);
  }

  async get(id: number) {
    const repo = this.repo();
    const row = await repo.findById(id);
    if (!row) {
      throw new AppError('NOT_FOUND', '科研项目不存在');
    }
    const [topicIds, needCount, activeNeedCount] = await Promise.all([
      repo.topicIds(id),
      repo.countNeeds(id, false),
      repo.activeNeedCount(id),
    ]);
    const names = await this.loadDisplayNames(row);
    return {
      ...toPublicResearchProject(row),
      topicIds,
      organizationName: names.organizationName,
      leaderContactName: names.leaderContactName,
      needCount,
      activeNeedCount,
      warnings: [],
    };
  }

  private async loadDisplayNames(row: ResearchProjectRow) {
    const orgRow = await this.db
      .prepare('SELECT name FROM organization_unit WHERE id = ?')
      .bind(row.organization_unit_id)
      .first<{ name: string }>();
    const contactRow = row.leader_contact_id
      ? await this.db
          .prepare('SELECT name FROM contact WHERE id = ?')
          .bind(row.leader_contact_id)
          .first<{ name: string }>()
      : null;
    return {
      organizationName: orgRow?.name ?? '',
      leaderContactName: contactRow?.name ?? null,
    };
  }

  async list(input: {
    q?: string;
    organizationUnitId?: number;
    ownerAccountId?: number;
    status?: ResearchProjectStatus;
    topicId?: number;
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
      archived: input.archived ?? false,
      sortColumn: projectSortColumn(input.sort),
      page: input.page,
      pageSize: input.pageSize,
    });
    return {
      items: rows.map(toPublicResearchProject),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  /** Returns a data-quality warning when the leader lacks a current affiliation in the org tree. */
  private async affiliationWarning(
    leaderContactId: number | null | undefined,
    organizationUnitId: number,
  ): Promise<string[]> {
    if (!leaderContactId) {
      return [];
    }
    const hasAffiliation = await new ProcurementNeedRepository(this.db).contactHasAffiliationInTree(
      leaderContactId,
      organizationUnitId,
    );
    if (hasAffiliation) {
      return [];
    }
    return ['负责人老师在项目组织树内没有当前任职，请核实'];
  }

  async create(input: ProjectCreateInput) {
    const org = await this.db
      .prepare('SELECT id FROM organization_unit WHERE id = ? AND archived_at IS NULL')
      .bind(input.organizationUnitId)
      .first<{ id: number }>();
    if (!org) {
      throw new AppError('NOT_FOUND', '组织节点不存在或已归档');
    }
    if (input.endDate && input.startDate && input.endDate < input.startDate) {
      throw new AppError('VALIDATION_ERROR', '结束日期不能早于开始日期', {
        endDate: '结束日期需不早于开始日期',
      });
    }
    const warnings = await this.affiliationWarning(input.leaderContactId, input.organizationUnitId);
    const now = input.now;
    const result = await this.db
      .prepare(
        `INSERT INTO research_project (
           organization_unit_id, leader_contact_id, name, project_type, funding_source,
           project_code, status, budget_cents, start_date, end_date, owner_account_id,
           description, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.organizationUnitId,
        input.leaderContactId ?? null,
        input.name.trim(),
        input.projectType,
        input.fundingSource?.trim() || null,
        input.projectCode?.trim() || null,
        input.status ?? 'planning',
        input.budgetCents ?? null,
        input.startDate ?? null,
        input.endDate ?? null,
        input.ownerAccountId ?? input.actor.id,
        input.description?.trim() || null,
        now,
        now,
      )
      .run();
    const id = Number(result.meta.last_row_id);
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action: 'research_project.create',
          entityType: 'research_project',
          entityId: id,
          after: { name: input.name.trim(), status: input.status ?? 'planning', projectType: input.projectType },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action: 'research_project.create',
          entityType: 'research_project',
          entityId: id,
          after: { name: input.name.trim(), status: input.status ?? 'planning', projectType: input.projectType },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: now,
        }).params,
      )
      .run();
    return { ...(await this.get(id)), warnings };
  }

  async patch(input: ProjectPatchInput) {
    const repo = this.repo();
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '科研项目不存在');
    }
    if (current.archived_at) {
      throw new AppError('NOT_FOUND', '科研项目已归档');
    }
    const currentStatus = current.status as ResearchProjectStatus;
    if (input.status !== undefined && input.status !== currentStatus) {
      if (currentStatus === 'completed' || currentStatus === 'cancelled') {
        throw new AppError(
          'PROJECT_STATUS_TRANSITION_INVALID',
          `项目已处于 ${currentStatus} 状态，不能直接修改状态`,
        );
      }
      if (input.status === 'cancelled') {
        if (!input.reason || input.reason.trim().length === 0) {
          throw new AppError('VALIDATION_ERROR', '取消项目必须填写原因', {
            reason: '必填',
          });
        }
      } else {
        assertAdjacentProjectTransition(currentStatus, input.status);
      }
    }
    if (
      input.startDate !== undefined &&
      input.endDate !== undefined &&
      input.startDate &&
      input.endDate &&
      input.endDate < input.startDate
    ) {
      throw new AppError('VALIDATION_ERROR', '结束日期不能早于开始日期', {
        endDate: '结束日期需不早于开始日期',
      });
    }
    if (input.organizationUnitId !== undefined && input.organizationUnitId !== current.organization_unit_id) {
      const org = await this.db
        .prepare('SELECT id FROM organization_unit WHERE id = ? AND archived_at IS NULL')
        .bind(input.organizationUnitId)
        .first<{ id: number }>();
      if (!org) {
        throw new AppError('NOT_FOUND', '组织节点不存在或已归档');
      }
    }
    const nextOrg = input.organizationUnitId ?? current.organization_unit_id;
    const nextLeader =
      input.leaderContactId === undefined ? current.leader_contact_id : input.leaderContactId;
    const warnings = await this.affiliationWarning(nextLeader, nextOrg);

    const nextStatus = input.status ?? currentStatus;
    const before = { name: current.name, status: current.status, budgetCents: current.budget_cents };
    const updateResult = await this.db
      .prepare(
        `UPDATE research_project SET
           organization_unit_id = ?, leader_contact_id = ?, name = ?, project_type = ?,
           funding_source = ?, project_code = ?, status = ?, budget_cents = ?,
           start_date = ?, end_date = ?, owner_account_id = ?, description = ?,
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
      )
      .bind(
        nextOrg,
        nextLeader,
        input.name === undefined ? current.name : input.name.trim(),
        input.projectType ?? current.project_type,
        input.fundingSource === undefined
          ? current.funding_source
          : input.fundingSource?.trim() || null,
        input.projectCode === undefined
          ? current.project_code
          : input.projectCode?.trim() || null,
        nextStatus,
        input.budgetCents === undefined ? current.budget_cents : input.budgetCents,
        input.startDate === undefined ? current.start_date : input.startDate,
        input.endDate === undefined ? current.end_date : input.endDate,
        input.ownerAccountId === undefined ? current.owner_account_id : input.ownerAccountId,
        input.description === undefined
          ? current.description
          : input.description?.trim() || null,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();
    if ((updateResult.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action:
            input.status !== undefined && input.status !== currentStatus
              ? 'research_project.status'
              : 'research_project.update',
          entityType: 'research_project',
          entityId: current.id,
          before,
          after: {
            name: input.name === undefined ? current.name : input.name.trim(),
            status: nextStatus,
            budgetCents: input.budgetCents === undefined ? current.budget_cents : input.budgetCents,
          },
          reason: input.reason ?? null,
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action:
            input.status !== undefined && input.status !== currentStatus
              ? 'research_project.status'
              : 'research_project.update',
          entityType: 'research_project',
          entityId: current.id,
          before,
          after: {
            name: input.name === undefined ? current.name : input.name.trim(),
            status: nextStatus,
            budgetCents: input.budgetCents === undefined ? current.budget_cents : input.budgetCents,
          },
          reason: input.reason ?? null,
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    return { ...(await this.get(input.id)), warnings };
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
      throw new AppError('NOT_FOUND', '科研项目不存在');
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
      this.db.prepare('DELETE FROM research_project_topic WHERE research_project_id = ?').bind(input.id),
    ];
    for (const topicId of uniqueIds) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO research_project_topic (research_project_id, research_topic_id, created_at, created_by_account_id)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(input.id, topicId, input.now, input.actor.id),
      );
    }
    statements.push(
      this.db
        .prepare(
          'UPDATE research_project SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?',
        )
        .bind(input.now, input.id, input.rowVersion),
    );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'research_project.topics',
      entityType: 'research_project',
      entityId: input.id,
      after: { topicIds: uniqueIds },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'research_project', id: input.id, expectedRowVersion: input.rowVersion }],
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
      throw new AppError('NOT_FOUND', '科研项目不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (!input.restore) {
      const unarchivedNeeds = await repo.countNeeds(input.id, true);
      if (unarchivedNeeds > 0) {
        throw new AppError('PROJECT_HAS_ACTIVE_NEEDS', `项目仍有 ${unarchivedNeeds} 条未归档采购需求，不能归档`, {
          needCount: String(unarchivedNeeds),
        });
      }
    }
    const result = await this.db
      .prepare(
        `UPDATE research_project SET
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
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action: input.restore ? 'research_project.restore' : 'research_project.archive',
          entityType: 'research_project',
          entityId: current.id,
          before: { archivedAt: current.archived_at },
          after: { archivedAt: input.restore ? null : input.now },
          reason: input.reason,
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action: input.restore ? 'research_project.restore' : 'research_project.archive',
          entityType: 'research_project',
          entityId: current.id,
          before: { archivedAt: current.archived_at },
          after: { archivedAt: input.restore ? null : input.now },
          reason: input.reason,
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    return this.get(input.id);
  }
}
