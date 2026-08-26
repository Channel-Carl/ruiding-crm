import type { ActivityType, TaskPriority, TaskStatus } from '@ruiding/shared';

export type ActivityRow = {
  id: number;
  type: string;
  occurred_at: string;
  organization_unit_id: number | null;
  contact_id: number | null;
  opportunity_id: number | null;
  subject: string;
  content: string;
  outcome: string | null;
  is_meaningful_progress: number;
  created_by_account_id: number;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
};

export type TaskRow = {
  id: number;
  title: string;
  description: string | null;
  assignee_account_id: number;
  due_at: string;
  priority: string;
  status: string;
  completed_at: string | null;
  organization_unit_id: number | null;
  contact_id: number | null;
  opportunity_id: number | null;
  service_case_id: number | null;
  source_activity_id: number | null;
  parent_task_id: number | null;
  created_by_account_id: number;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
};
const ACTIVITY_SORT_COLUMNS: Record<string, string> = {
  occurredAt: 'a.occurred_at',
  createdAt: 'a.created_at',
};
const TASK_SORT_COLUMNS: Record<string, string> = {
  dueAt: 't.due_at',
  priority: 't.priority',
  createdAt: 't.created_at',
};

export function activitySortColumn(sortKey: string | undefined): string {
  return ACTIVITY_SORT_COLUMNS[sortKey ?? ''] ?? 'a.occurred_at';
}

export function taskSortColumn(sortKey: string | undefined): string {
  return TASK_SORT_COLUMNS[sortKey ?? ''] ?? 't.due_at';
}

export class WorkRepository {
  constructor(private readonly db: D1Database) {}

  findActivityById(id: number): Promise<ActivityRow | null> {
    return this.db
      .prepare('SELECT * FROM activity WHERE id = ?')
      .bind(id)
      .first<ActivityRow>();
  }

  findTaskById(id: number): Promise<TaskRow | null> {
    return this.db
      .prepare('SELECT * FROM task WHERE id = ?')
      .bind(id)
      .first<TaskRow>();
  }

  async listActivities(input: {
    organizationUnitId?: number;
    contactId?: number;
    opportunityId?: number;
    createdByAccountId?: number;
    type?: ActivityType;
    meaningfulOnly?: boolean;
    occurredFrom?: string;
    occurredTo?: string;
    archived?: boolean;
    sortColumn: string;
    page: number;
    pageSize: number;
  }): Promise<{ rows: ActivityRow[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (!input.archived) {
      where.push('a.archived_at IS NULL');
    }
    const linkFilters: Array<[string, unknown]> = [
      ['a.organization_unit_id', input.organizationUnitId],
      ['a.contact_id', input.contactId],
      ['a.opportunity_id', input.opportunityId],
    ];
    for (const [column, value] of linkFilters) {
      if (value !== undefined) {
        where.push(`${column} = ?`);
        params.push(value);
      }
    }
    if (input.createdByAccountId) {
      where.push('a.created_by_account_id = ?');
      params.push(input.createdByAccountId);
    }
    if (input.type) {
      where.push('a.type = ?');
      params.push(input.type);
    }
    if (input.meaningfulOnly === true) {
      where.push('a.is_meaningful_progress = 1');
    }
    if (input.occurredFrom) {
      where.push('a.occurred_at >= ?');
      params.push(input.occurredFrom);
    }
    if (input.occurredTo) {
      where.push('a.occurred_at <= ?');
      params.push(input.occurredTo);
    }
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM activity a ${whereClause}`)
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT a.* FROM activity a ${whereClause}
         ORDER BY ${input.sortColumn} DESC, a.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<ActivityRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
  }

  async listTasks(input: {
    assigneeAccountId?: number;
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
    sortColumn: string;
    sortDirection: 'ASC' | 'DESC';
    page: number;
    pageSize: number;
    nowIso: string;
    shanghaiDayStartUtc: string;
    shanghaiDayEndUtc: string;
  }): Promise<{ rows: TaskRow[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (!input.archived) {
      where.push('t.archived_at IS NULL');
    }
    if (input.assigneeAccountId) {
      where.push('t.assignee_account_id = ?');
      params.push(input.assigneeAccountId);
    }
    if (input.status) {
      where.push('t.status = ?');
      params.push(input.status);
    }
    if (input.priority) {
      where.push('t.priority = ?');
      params.push(input.priority);
    }
    if (input.dueFrom) {
      where.push('t.due_at >= ?');
      params.push(input.dueFrom);
    }
    if (input.dueTo) {
      where.push('t.due_at <= ?');
      params.push(input.dueTo);
    }
    if (input.overdue === true) {
      where.push("t.status = 'pending' AND t.due_at < ?");
      params.push(input.nowIso);
    }
    if (input.today === true) {
      where.push("t.status = 'pending' AND t.due_at >= ? AND t.due_at < ?");
      params.push(input.shanghaiDayStartUtc, input.shanghaiDayEndUtc);
    }
    const linkFilters: Array<[string, unknown]> = [
      ['t.organization_unit_id', input.organizationUnitId],
      ['t.contact_id', input.contactId],
      ['t.opportunity_id', input.opportunityId],
      ['t.service_case_id', input.serviceCaseId],
    ];
    for (const [column, value] of linkFilters) {
      if (value !== undefined) {
        where.push(`${column} = ?`);
        params.push(value);
      }
    }
    if (input.parentTaskId) {
      where.push('t.parent_task_id = ?');
      params.push(input.parentTaskId);
    } else if (input.rootsOnly) {
      where.push('t.parent_task_id IS NULL');
    }
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM task t ${whereClause}`)
      .bind(...params)
      .first<{ count: number }>();
    const direction = input.sortDirection === 'ASC' ? 'ASC' : 'DESC';
    const rows = await this.db
      .prepare(
        `SELECT t.* FROM task t ${whereClause}
         ORDER BY ${input.sortColumn} ${direction}, t.id ${direction} LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<TaskRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
  }

  async listSubtasksByParentIds(parentIds: number[]): Promise<TaskRow[]> {
    if (parentIds.length === 0) return [];
    const placeholders = parentIds.map(() => '?').join(', ');
    const rows = await this.db
      .prepare(
        `SELECT t.* FROM task t
         WHERE t.parent_task_id IN (${placeholders}) AND t.archived_at IS NULL
         ORDER BY t.due_at ASC, t.id ASC`,
      )
      .bind(...parentIds)
      .all<TaskRow>();
    return rows.results;
  }

  /** Max meaningful activity time for an opportunity (unarchived only). */
  maxMeaningfulActivityAt(opportunityId: number): Promise<string | null> {
    return this.db
      .prepare(
        `SELECT MAX(occurred_at) AS value FROM activity
         WHERE opportunity_id = ? AND is_meaningful_progress = 1 AND archived_at IS NULL`,
      )
      .bind(opportunityId)
      .first<{ value: string | null }>()
      .then((row) => row?.value ?? null);
  }

  /** Max real stage-change time for an opportunity. */
  maxStageChangeAt(opportunityId: number): Promise<string | null> {
    return this.db
      .prepare(
        'SELECT MAX(changed_at) AS value FROM opportunity_stage_history WHERE opportunity_id = ?',
      )
      .bind(opportunityId)
      .first<{ value: string | null }>()
      .then((row) => row?.value ?? null);
  }

  async recomputeOpportunityLastMeaningful(db: D1Database, opportunityId: number, now: string): Promise<void> {
    await db
      .prepare(
        `UPDATE opportunity SET
           last_meaningful_activity_at = (
             SELECT MAX(value) FROM (
               SELECT MAX(occurred_at) AS value FROM activity
                 WHERE opportunity_id = ? AND is_meaningful_progress = 1 AND archived_at IS NULL
               UNION ALL
               SELECT MAX(changed_at) AS value FROM opportunity_stage_history WHERE opportunity_id = ?
             )
           ),
           updated_at = ?, row_version = row_version + 1
         WHERE id = ?`,
      )
      .bind(opportunityId, opportunityId, now, opportunityId)
      .run();
  }

  async recomputeContactLastContactAt(db: D1Database, contactId: number, now: string): Promise<void> {
    await db
      .prepare(
        `UPDATE contact SET last_contact_at = (
           SELECT MAX(occurred_at) FROM activity
           WHERE contact_id = ? AND archived_at IS NULL
         ), updated_at = ? WHERE id = ?`,
      )
      .bind(contactId, now, contactId)
      .run();
  }

  accountIsActive(id: number): Promise<boolean> {
    return this.db
      .prepare('SELECT is_active FROM account WHERE id = ?')
      .bind(id)
      .first<{ is_active: number }>()
      .then((row) => row?.is_active === 1);
  }
}
