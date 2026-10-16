import { taskStoredSnapshot } from '../../db/transaction/work-audit';
import { TASK_STATUS_LABELS, labelOf, type TaskPriority, type TaskStatus } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { auditStatement, guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import { isCheckConstraintFailure, runGuardedBatch } from '../../db/transaction/guarded-batch';
import {
  taskSortColumn,
  WorkRepository,
  type TaskRow,
} from '../../db/repositories/work.repository';
import type { ServiceBase } from './activity.service';
import { ActivityService } from './activity.service';

export function toPublicTask(row: TaskRow) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    assigneeAccountId: row.assignee_account_id,
    dueAt: row.due_at,
    priority: row.priority as TaskPriority,
    status: row.status as TaskStatus,
    completedAt: row.completed_at,
    organizationUnitId: row.organization_unit_id,
    contactId: row.contact_id,
    opportunityId: row.opportunity_id,
    serviceCaseId: row.service_case_id,
    sourceActivityId: row.source_activity_id,
    parentTaskId: row.parent_task_id,
    createdByAccountId: row.created_by_account_id,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

export class TaskService {
  constructor(private readonly db: D1Database) {}

  private repo(): WorkRepository {
    return new WorkRepository(this.db);
  }

  private helper(): ActivityService {
    return new ActivityService(this.db);
  }

  async createTask(
    input: ServiceBase & {
      title?: string;
      description?: string | null;
      assigneeAccountId?: number;
      dueAt?: string;
      priority?: TaskPriority;
      sourceActivityId?: number | null;
      parentTaskId?: number;
    } & {
      organizationUnitId?: number | null;
      contactId?: number | null;
      opportunityId?: number | null;
      serviceCaseId?: number | null;
    },
  ) {
    let organizationUnitId = input.organizationUnitId ?? null;
    let contactId = input.contactId ?? null;
    let opportunityId = input.opportunityId ?? null;
    let serviceCaseId = input.serviceCaseId ?? null;
    let parentTaskId: number | null = null;

    if (input.parentTaskId) {
      const parent = await this.repo().findTaskById(input.parentTaskId);
      if (!parent || parent.archived_at) {
        throw new AppError('NOT_FOUND', '所选上级待办不存在，请重新选择。');
      }
      if (parent.parent_task_id) {
        throw new AppError('VALIDATION_ERROR', '子待办不能再挂子待办，请选择顶级待办');
      }
      parentTaskId = parent.id;
      organizationUnitId = parent.organization_unit_id;
      contactId = parent.contact_id;
      opportunityId = parent.opportunity_id;
      serviceCaseId = parent.service_case_id;
    }

    const title = input.title?.trim() || '未命名待办';
    const dueAt = input.dueAt ?? input.now;
    const assignee = input.assigneeAccountId ?? input.actor.id;
    await this.helper().validateAssignee(assignee);
    const insert = this.db
      .prepare(
        `INSERT INTO task (
           title, description, assignee_account_id, due_at, priority,
           organization_unit_id, contact_id, opportunity_id, service_case_id,
           source_activity_id, parent_task_id, created_by_account_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        title,
        input.description ?? null,
        assignee,
        dueAt,
        input.priority ?? 'normal',
        organizationUnitId,
        contactId,
        opportunityId,
        serviceCaseId,
        input.sourceActivityId ?? null,
        parentTaskId,
        input.actor.id,
        input.now,
        input.now,
      );
    const audit = auditStatement({
      accountId: input.actor.id,
      action: 'task.create',
      entityType: 'task',
      entityId: { sql: 't.id', params: [] },
      after: taskStoredSnapshot(),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      rowSource: { sql: 'FROM task t WHERE t.id = last_insert_rowid()', params: [] },
    });
    const results = await this.db.batch([insert, this.db.prepare(audit.sql).bind(...audit.params)]);
    const id = Number(results[0]!.meta.last_row_id);
    return this.getTask(id);
  }

  async getTask(id: number) {
    const row = await this.repo().findTaskById(id);
    if (!row) {
      throw new AppError('NOT_FOUND', '找不到这条待办。请返回列表刷新后再打开。');
    }
    return toPublicTask(row);
  }

  async listTasks(input: {
    id?: number;
    q?: string;
    assigneeAccountId?: number;
    mineAccountId?: number;
    status?: TaskStatus;
    priority?: TaskPriority;
    dueFrom?: string;
    dueTo?: string;
    overdue?: boolean;
    today?: boolean;
    organizationUnitId?: number;
    contactId?: number;
    opportunityId?: number;
    serviceCaseId?: number;
    parentTaskId?: number;
    rootsOnly?: boolean;
    archived?: boolean;
    sort?: string;
    sortDirection?: 'ASC' | 'DESC';
    page: number;
    pageSize: number;
    nowIso: string;
    shanghaiDayStartUtc: string;
    shanghaiDayEndUtc: string;
  }) {
    const effectiveAssignee = input.mineAccountId ?? input.assigneeAccountId;
    const { rows, total } = await this.repo().listTasks({
      ...input,
      q: input.q?.trim() || undefined,
      assigneeAccountId: effectiveAssignee,
      sortColumn: taskSortColumn(input.sort),
      sortDirection: input.sortDirection ?? 'DESC',
    });

    if (!input.rootsOnly) {
      const items = rows.map(toPublicTask);
      await this.attachRelatedNames(items);
      return { items, page: input.page, pageSize: input.pageSize, total };
    }

    const subtaskRows = await this.repo().listSubtasksByParentIds(rows.map((row) => row.id));
    const subtasksByParent = new Map<number, TaskRow[]>();
    for (const row of subtaskRows) {
      if (!row.parent_task_id) continue;
      const bucket = subtasksByParent.get(row.parent_task_id) ?? [];
      bucket.push(row);
      subtasksByParent.set(row.parent_task_id, bucket);
    }

    const items = rows.map((row) => ({
      ...toPublicTask(row),
      subtasks: (subtasksByParent.get(row.id) ?? []).map(toPublicTask),
    }));
    await this.attachRelatedNames(items);
    for (const item of items) {
      await this.attachRelatedNames(item.subtasks ?? []);
    }

    return {
      items,
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  /** Enrich tasks with organization/contact/opportunity display names (batched, no N+1). */
  private async attachRelatedNames<
    T extends {
      organizationUnitId: number | null;
      contactId: number | null;
      opportunityId: number | null;
      organizationName?: string;
      contactName?: string | null;
      opportunityTitle?: string | null;
    },
  >(items: T[]): Promise<void> {
    const orgIds = [
      ...new Set(
        items
          .map((item) => item.organizationUnitId)
          .filter((id): id is number => typeof id === 'number'),
      ),
    ];
    const contactIds = [
      ...new Set(
        items.map((item) => item.contactId).filter((id): id is number => typeof id === 'number'),
      ),
    ];
    const oppIds = [
      ...new Set(
        items
          .map((item) => item.opportunityId)
          .filter((id): id is number => typeof id === 'number'),
      ),
    ];
    const [orgNames, contactNames, oppTitles] = await Promise.all([
      this.idNameMap('organization_unit', 'name', orgIds),
      this.idNameMap('contact', 'name', contactIds),
      this.idNameMap('opportunity', 'title', oppIds),
    ]);
    for (const item of items) {
      item.organizationName = item.organizationUnitId
        ? (orgNames.get(item.organizationUnitId) ?? '')
        : '';
      item.contactName = item.contactId ? (contactNames.get(item.contactId) ?? null) : null;
      item.opportunityTitle = item.opportunityId
        ? (oppTitles.get(item.opportunityId) ?? null)
        : null;
    }
  }

  /** Table/column pairs are internal literals only — never user input. */
  private async idNameMap(
    table: 'organization_unit' | 'contact' | 'opportunity',
    column: 'name' | 'title',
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

  /** Todo stat cards: current pending stock vs the same stock as of end of yesterday. */
  async stats(nowIso: string) {
    const OFFSET = 8 * 60 * 60 * 1000;
    const localDay = Math.floor((Date.parse(nowIso) + OFFSET) / 86_400_000);
    const dayStartUtc = new Date(localDay * 86_400_000 - OFFSET).toISOString();
    const dayEndUtc = new Date((localDay + 1) * 86_400_000 - OFFSET).toISOString();
    const prevDayStartUtc = new Date((localDay - 1) * 86_400_000 - OFFSET).toISOString();
    const counts = await this.repo().taskStats({
      nowIso,
      dayStartUtc,
      dayEndUtc,
      prevDayStartUtc,
      prevDayEndUtc: dayStartUtc,
    });
    const card = (value: number, previousValue: number) => ({ value, previousValue });
    return {
      asOf: nowIso.slice(0, 10),
      total: card(counts.totalNow, counts.totalPrev),
      todayDue: card(counts.todayNow, counts.todayPrev),
      overdue: card(counts.overdueNow, counts.overduePrev),
    };
  }

  private async loadMutable(id: number, rowVersion: number): Promise<TaskRow> {
    const current = await this.repo().findTaskById(id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '找不到这条待办。请返回列表刷新后再打开。');
    }
    if (current.row_version !== rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    return current;
  }

  async patchTask(
    input: ServiceBase & {
      id: number;
      title?: string;
      description?: string | null;
      dueAt?: string;
      priority?: TaskPriority;
      assigneeAccountId?: number;
      rowVersion: number;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    const nextAssignee = input.assigneeAccountId ?? current.assignee_account_id;
    if (nextAssignee !== current.assignee_account_id) {
      await this.helper().validateAssignee(nextAssignee);
    }
    const update = this.db
      .prepare(
        `UPDATE task SET title = ?, description = ?, due_at = ?, priority = ?, assignee_account_id = ?,
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
      )
      .bind(
        input.title === undefined ? current.title : input.title.trim(),
        input.description === undefined ? current.description : input.description,
        input.dueAt ?? current.due_at,
        input.priority ?? current.priority,
        nextAssignee,
        input.now,
        input.id,
        input.rowVersion,
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'task.update',
      entityType: 'task',
      entityId: current.id,
      before: toPublicTask(current),
      after: taskStoredSnapshot(),
      reason: null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: { sql: 'FROM (SELECT 1) seed LEFT JOIN task t ON t.id = ?', params: [input.id] },
    });
    await runGuardedBatch(this.db, [update, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.getTask(input.id);
  }

  /** Terminal state transitions run as one guarded batch. */
  private async transition(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      fieldSql: string;
      fields: Record<string, unknown>;
      action: string;
      reason?: string | null;
      requireStatus?: string;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (input.requireStatus && current.status !== input.requireStatus) {
      throw new AppError(
        'TASK_STATUS_TRANSITION_INVALID',
        `只有「${labelOf(TASK_STATUS_LABELS, input.requireStatus)}」的待办才能这样做。请刷新后查看当前状态。`,
      );
    }
    const statements = [
      this.db
        .prepare(
          `UPDATE task SET ${input.fieldSql}, updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
        )
        .bind(...Object.values(input.fields), input.now, input.id, input.rowVersion),
    ];
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: input.action,
      entityType: 'task',
      entityId: current.id,
      before: toPublicTask(current),
      after: taskStoredSnapshot(),
      reason: input.reason ?? null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: { sql: 'FROM (SELECT 1) seed LEFT JOIN task t ON t.id = ?', params: [input.id] },
    });
    statements.push(this.db.prepare(audit.sql).bind(...audit.params));
    try {
      await runGuardedBatch(this.db, statements);
    } catch (error) {
      // Real D1 CHECK text is the constraint expression, not the table name.
      if (isCheckConstraintFailure(error, 'completed_at IS NOT NULL')) {
        throw new AppError('INTERNAL_ERROR', '待办状态没改成功，请刷新后再试');
      }
      throw error;
    }
    return this.getTask(input.id);
  }

  async complete(input: ServiceBase & { id: number; rowVersion: number }) {
    return this.transition({
      ...input,
      fieldSql: 'status = ?, completed_at = ?',
      fields: { status: 'completed', completed_at: input.now },
      action: 'task.complete',
      requireStatus: 'pending',
    });
  }

  async cancel(input: ServiceBase & { id: number; rowVersion: number; reason: string }) {
    return this.transition({
      ...input,
      fieldSql: 'status = ?, completed_at = NULL',
      fields: { status: 'cancelled' },
      action: 'task.cancel',
      reason: input.reason,
      requireStatus: 'pending',
    });
  }

  async reopen(input: ServiceBase & { id: number; rowVersion: number; dueAt?: string }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'completed' && current.status !== 'cancelled') {
      throw new AppError(
        'TASK_STATUS_TRANSITION_INVALID',
        '只有已完成或已取消的待办可以重新打开。请刷新后查看当前状态',
      );
    }
    return this.transition({
      ...input,
      fieldSql:
        input.dueAt !== undefined
          ? "status = 'pending', completed_at = NULL, due_at = ?"
          : "status = 'pending', completed_at = NULL",
      fields: input.dueAt !== undefined ? { due_at: input.dueAt } : {},
      action: 'task.reopen',
    });
  }

  async archive(
    input: ServiceBase & { id: number; rowVersion: number; restore: boolean; reason: string },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    const update = this.db
      .prepare(
        `UPDATE task SET archived_at = ?, archived_by_account_id = ?, updated_at = ?, row_version = row_version + 1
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
      action: input.restore ? 'task.restore' : 'task.archive',
      entityType: 'task',
      entityId: current.id,
      before: toPublicTask(current),
      after: taskStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: { sql: 'FROM (SELECT 1) seed LEFT JOIN task t ON t.id = ?', params: [input.id] },
    });
    await runGuardedBatch(this.db, [update, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.getTask(input.id);
  }
}
