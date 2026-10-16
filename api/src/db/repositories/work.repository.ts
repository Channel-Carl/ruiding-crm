import {
  TASK_STATUSES,
  type ActivityType,
  type TaskPriority,
  type TaskStatus,
} from '@ruiding/shared';
import { escapeLike } from '../../lib/query';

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

export type ActivityListRow = ActivityRow & {
  organization_name: string | null;
  contact_name: string | null;
  opportunity_title: string | null;
  created_by_name: string;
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
const TASK_STATUS_ORDER_SQL = `CASE t.status ${TASK_STATUSES.map((status, index) => `WHEN '${status}' THEN ${index}`).join(' ')} END`;

export function activitySortColumn(sortKey: string | undefined): string {
  return ACTIVITY_SORT_COLUMNS[sortKey ?? ''] ?? 'a.occurred_at';
}

export function taskSortColumn(sortKey: string | undefined): string {
  return TASK_SORT_COLUMNS[sortKey ?? ''] ?? 't.due_at';
}

export class WorkRepository {
  constructor(private readonly db: D1Database) {}

  findActivityById(id: number): Promise<ActivityRow | null> {
    return this.db.prepare('SELECT * FROM activity WHERE id = ?').bind(id).first<ActivityRow>();
  }

  findTaskById(id: number): Promise<TaskRow | null> {
    return this.db.prepare('SELECT * FROM task WHERE id = ?').bind(id).first<TaskRow>();
  }

  async listActivities(input: {
    id?: number;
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
  }): Promise<{ rows: ActivityListRow[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (input.id) {
      where.push('a.id = ?');
      params.push(input.id);
    }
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
        `SELECT a.*,
                org.name AS organization_name,
                ct.name AS contact_name,
                opp.title AS opportunity_title,
                creator.display_name AS created_by_name
         FROM activity a
         LEFT JOIN opportunity opp ON opp.id = a.opportunity_id
         LEFT JOIN organization_unit org ON org.id = COALESCE(a.organization_unit_id, opp.organization_unit_id)
         LEFT JOIN contact ct ON ct.id = a.contact_id
         JOIN account creator ON creator.id = a.created_by_account_id
         ${whereClause}
         ORDER BY ${input.sortColumn} DESC, a.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<ActivityListRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
  }

  async listTasks(input: {
    id?: number;
    q?: string;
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
    if (input.id) {
      where.push('t.id = ?');
      params.push(input.id);
    }
    if (!input.archived) {
      where.push('t.archived_at IS NULL');
    }
    if (input.q) {
      const like = `%${escapeLike(input.q)}%`;
      where.push(
        `(t.title LIKE ? ESCAPE '\\'
          OR EXISTS (SELECT 1 FROM opportunity o WHERE o.id = t.opportunity_id AND o.title LIKE ? ESCAPE '\\')
          OR EXISTS (SELECT 1 FROM organization_unit org WHERE org.id = t.organization_unit_id AND org.name LIKE ? ESCAPE '\\')
          OR EXISTS (SELECT 1 FROM contact ct WHERE ct.id = t.contact_id AND ct.name LIKE ? ESCAPE '\\'))`,
      );
      params.push(like, like, like, like);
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
         ORDER BY ${TASK_STATUS_ORDER_SQL}, ${input.sortColumn} ${direction}, t.id ${direction} LIMIT ? OFFSET ?`,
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
         ORDER BY ${TASK_STATUS_ORDER_SQL}, t.due_at ASC, t.id ASC`,
      )
      .bind(...parentIds)
      .all<TaskRow>();
    return rows.results;
  }

  /**
   * Todo stat cards in one scan: pending total / due today / overdue,
   * each vs the same stock as of the end of yesterday (Shanghai).
   * A task counted as pending yesterday = created before yesterday ended
   * AND (still pending OR finished/cancelled after yesterday ended).
   */
  async taskStats(input: {
    nowIso: string;
    dayStartUtc: string;
    dayEndUtc: string;
    prevDayStartUtc: string;
    prevDayEndUtc: string;
  }): Promise<{
    totalNow: number;
    todayNow: number;
    overdueNow: number;
    totalPrev: number;
    todayPrev: number;
    overduePrev: number;
  }> {
    const { prevDayEndUtc: prevEnd } = input;
    const pendingAtPrev =
      "(t.created_at < ? AND (t.status = 'pending' OR t.completed_at >= ? OR (t.status = 'cancelled' AND t.updated_at >= ?)))";
    const row = await this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN t.status = 'pending' THEN 1 ELSE 0 END) AS totalNow,
           SUM(CASE WHEN t.status = 'pending' AND t.due_at >= ? AND t.due_at < ? THEN 1 ELSE 0 END) AS todayNow,
           SUM(CASE WHEN t.status = 'pending' AND t.due_at < ? THEN 1 ELSE 0 END) AS overdueNow,
           SUM(CASE WHEN ${pendingAtPrev} THEN 1 ELSE 0 END) AS totalPrev,
           SUM(CASE WHEN ${pendingAtPrev} AND t.due_at >= ? AND t.due_at < ? THEN 1 ELSE 0 END) AS todayPrev,
           SUM(CASE WHEN ${pendingAtPrev} AND t.due_at < ? THEN 1 ELSE 0 END) AS overduePrev
         FROM task t WHERE t.archived_at IS NULL`,
      )
      .bind(
        input.dayStartUtc,
        input.dayEndUtc,
        input.nowIso,
        prevEnd,
        prevEnd,
        prevEnd,
        prevEnd,
        prevEnd,
        prevEnd,
        input.prevDayStartUtc,
        prevEnd,
        prevEnd,
        prevEnd,
        prevEnd,
        prevEnd,
      )
      .first<{
        totalNow: number | null;
        todayNow: number | null;
        overdueNow: number | null;
        totalPrev: number | null;
        todayPrev: number | null;
        overduePrev: number | null;
      }>();
    return {
      totalNow: row?.totalNow ?? 0,
      todayNow: row?.todayNow ?? 0,
      overdueNow: row?.overdueNow ?? 0,
      totalPrev: row?.totalPrev ?? 0,
      todayPrev: row?.todayPrev ?? 0,
      overduePrev: row?.overduePrev ?? 0,
    };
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

  async recomputeOpportunityLastMeaningful(
    db: D1Database,
    opportunityId: number,
    now: string,
  ): Promise<void> {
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

  async recomputeContactLastContactAt(
    db: D1Database,
    contactId: number,
    now: string,
  ): Promise<void> {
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
