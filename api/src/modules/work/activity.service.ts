import { taskStoredSnapshot } from '../../db/transaction/work-audit';
import { runGuardedBatch } from '../../db/transaction/guarded-batch';
import type { ActivityType, TaskPriority } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import {
  auditStatement,
  guardedAuditStatement,
  auditObjectSql,
} from '../../db/transaction/audit-and-settings';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  activitySortColumn,
  WorkRepository,
  type ActivityListRow,
  type ActivityRow,
} from '../../db/repositories/work.repository';

export interface ServiceBase {
  actor: AccountRow;
  now: string;
  requestId: string;
  ipHash: string | null;
}

interface LinkInput {
  organizationUnitId?: number | null;
  contactId?: number | null;
  opportunityId?: number | null;
}

export function toPublicActivity(row: ActivityRow) {
  return {
    id: row.id,
    type: row.type as ActivityType,
    occurredAt: row.occurred_at,
    organizationUnitId: row.organization_unit_id,
    contactId: row.contact_id,
    opportunityId: row.opportunity_id,
    subject: row.subject,
    content: row.content,
    outcome: row.outcome,
    isMeaningfulProgress: row.is_meaningful_progress === 1,
    createdByAccountId: row.created_by_account_id,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

function toActivityListItem(row: ActivityListRow) {
  return {
    ...toPublicActivity(row),
    organizationName: row.organization_name,
    contactName: row.contact_name,
    opportunityTitle: row.opportunity_title,
    createdByName: row.created_by_name,
  };
}

const ACTIVITY_AUDIT_COLUMNS = {
  id: 'id',
  type: 'type',
  occurredAt: 'occurred_at',
  organizationUnitId: 'organization_unit_id',
  contactId: 'contact_id',
  opportunityId: 'opportunity_id',
  subject: 'subject',
  content: 'content',
  outcome: 'outcome',
  isMeaningfulProgress: 'is_meaningful_progress',
  createdByAccountId: 'created_by_account_id',
  rowVersion: 'row_version',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  archivedAt: 'archived_at',
};
function activitySnapshot(row: ActivityRow) {
  return Object.fromEntries(
    Object.entries(ACTIVITY_AUDIT_COLUMNS).map(([key, column]) => [
      key,
      row[column as keyof ActivityRow],
    ]),
  );
}
function activityStoredSnapshot() {
  return auditObjectSql(
    Object.fromEntries(
      Object.entries(ACTIVITY_AUDIT_COLUMNS).map(([key, column]) => [key, { sql: `a.${column}` }]),
    ),
  );
}

export class ActivityService {
  constructor(private readonly db: D1Database) {}

  private repo(): WorkRepository {
    return new WorkRepository(this.db);
  }

  private deriveOppUpdates(
    opportunityId: number,
    input: ServiceBase,
    operationId: string,
  ): D1PreparedStatement[] {
    const dateSql = `(SELECT MAX(value) FROM (
      SELECT MAX(occurred_at) AS value FROM activity WHERE opportunity_id = ? AND is_meaningful_progress = 1 AND archived_at IS NULL
      UNION ALL SELECT MAX(changed_at) AS value FROM opportunity_stage_history WHERE opportunity_id = ?))`;
    const audit = auditStatement({
      accountId: input.actor.id,
      action: 'opportunity.activity_summary',
      entityType: 'opportunity',
      entityId: opportunityId,
      before: auditObjectSql({
        lastMeaningfulActivityAt: { sql: 'o.last_meaningful_activity_at' },
        rowVersion: { sql: 'o.row_version' },
      }),
      after: auditObjectSql({
        lastMeaningfulActivityAt: { sql: dateSql, params: [opportunityId, opportunityId] },
        rowVersion: { sql: 'o.row_version' },
      }),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { causedByOperationId: operationId },
      rowSource: {
        sql: `FROM opportunity o WHERE o.id = ? AND o.last_meaningful_activity_at IS NOT ${dateSql}`,
        params: [opportunityId, opportunityId, opportunityId],
      },
    });
    return [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(
          `UPDATE opportunity SET last_meaningful_activity_at = ${dateSql}, updated_at = ?
      WHERE id = ? AND last_meaningful_activity_at IS NOT ${dateSql}`,
        )
        .bind(opportunityId, opportunityId, input.now, opportunityId, opportunityId, opportunityId),
    ];
  }

  private deriveContactUpdates(
    contactId: number,
    input: ServiceBase,
    operationId: string,
  ): D1PreparedStatement[] {
    const dateSql =
      '(SELECT MAX(occurred_at) FROM activity WHERE contact_id = ? AND archived_at IS NULL)';
    const audit = auditStatement({
      accountId: input.actor.id,
      action: 'contact.activity_summary',
      entityType: 'contact',
      entityId: contactId,
      before: auditObjectSql({
        lastContactAt: { sql: 'co.last_contact_at' },
        rowVersion: { sql: 'co.row_version' },
      }),
      after: auditObjectSql({
        lastContactAt: { sql: dateSql, params: [contactId] },
        rowVersion: { sql: 'co.row_version' },
      }),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { causedByOperationId: operationId },
      rowSource: {
        sql: `FROM contact co WHERE co.id = ? AND co.last_contact_at IS NOT ${dateSql}`,
        params: [contactId, contactId],
      },
    });
    return [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(
          `UPDATE contact SET last_contact_at = ${dateSql}, updated_at = ? WHERE id = ? AND last_contact_at IS NOT ${dateSql}`,
        )
        .bind(contactId, input.now, contactId, contactId),
    ];
  }

  async createActivity(
    input: ServiceBase & {
      type?: ActivityType;
      occurredAt?: string;
      subject?: string;
      content?: string;
      outcome?: string | null;
      isMeaningfulProgress?: boolean;
      createTask?: {
        title?: string;
        description?: string | null;
        assigneeAccountId?: number;
        dueAt?: string;
        priority?: TaskPriority;
      } | null;
    } & LinkInput,
  ) {
    const type = input.type ?? 'note';
    const occurredAt = input.occurredAt ?? input.now;
    const subject = defaultText(input.subject, '跟进记录');
    const content = defaultText(input.content, '—');
    const meaningfulProgress = !!input.isMeaningfulProgress && !!input.opportunityId;
    if (input.createTask) {
      await this.validateAssignee(input.createTask.assigneeAccountId ?? input.actor.id);
    }
    const meaningful = meaningfulProgress ? 1 : 0;

    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO activity (
             type, occurred_at, organization_unit_id, contact_id, opportunity_id,
             subject, content, outcome,
             is_meaningful_progress, created_by_account_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          type,
          occurredAt,
          input.organizationUnitId ?? null,
          input.contactId ?? null,
          input.opportunityId ?? null,
          subject,
          content,
          input.outcome?.trim() || null,
          meaningful,
          input.actor.id,
          input.now,
          input.now,
        ),
    ];
    const operationId = crypto.randomUUID();
    const createAudit = auditStatement({
      accountId: input.actor.id,
      action: 'activity.create',
      entityType: 'activity',
      entityId: { sql: 'a.id', params: [] },
      after: activityStoredSnapshot(),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { operationId },
      rowSource: { sql: 'FROM activity a WHERE a.id = last_insert_rowid()', params: [] },
    });
    statements.push(this.db.prepare(createAudit.sql).bind(...createAudit.params));
    if (input.createTask) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO task (
        title, description, assignee_account_id, due_at, priority, organization_unit_id, contact_id, opportunity_id,
        source_activity_id, created_by_account_id, created_at, updated_at
      ) SELECT ?, ?, ?, ?, ?, a.organization_unit_id, a.contact_id, a.opportunity_id, a.id, ?, ?, ?
        FROM activity a JOIN audit_log source ON source.entity_id = a.id AND source.id = last_insert_rowid() AND source.action = 'activity.create'`,
          )
          .bind(
            defaultText(input.createTask.title, '未命名待办'),
            input.createTask.description ?? null,
            input.createTask.assigneeAccountId ?? input.actor.id,
            input.createTask.dueAt ?? input.now,
            input.createTask.priority ?? 'normal',
            input.actor.id,
            input.now,
            input.now,
          ),
      );
      const taskAudit = guardedAuditStatement({
        accountId: input.actor.id,
        action: 'task.create',
        entityType: 'task',
        entityId: { sql: 't.id', params: [] },
        after: taskStoredSnapshot(),
        requestId: input.requestId,
        ipHash: input.ipHash,
        createdAt: input.now,
        metadata: { causedByOperationId: operationId },
        guards: [],
        requireCondition: { sql: 'changes() = 1', params: [] },
        rowSource: {
          sql: 'FROM (SELECT 1) seed LEFT JOIN task t ON t.id = last_insert_rowid()',
          params: [],
        },
      });
      statements.push(this.db.prepare(taskAudit.sql).bind(...taskAudit.params));
    }
    if (input.opportunityId && meaningful === 1)
      statements.push(...this.deriveOppUpdates(input.opportunityId, input, operationId));
    if (input.contactId)
      statements.push(...this.deriveContactUpdates(input.contactId, input, operationId));
    const results = await this.db.batch(statements);
    const activityId = Number(results[0]!.meta.last_row_id);

    const row = await this.repo().findActivityById(activityId);
    return toPublicActivity(row!);
  }

  async getActivity(id: number) {
    const row = await this.repo().findActivityById(id);
    if (!row) {
      throw new AppError('NOT_FOUND', '找不到这条跟进记录。请刷新后再打开。');
    }
    return toPublicActivity(row);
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
    sort?: string;
    page: number;
    pageSize: number;
  }) {
    const { rows, total } = await this.repo().listActivities({
      ...input,
      sortColumn: activitySortColumn(input.sort),
    });
    return {
      items: rows.map(toActivityListItem),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  /** Correction requires a reason and recomputes derived dates within one batch. */
  async patchActivity(
    input: ServiceBase & {
      id: number;
      type?: ActivityType;
      occurredAt?: string;
      subject?: string;
      content?: string;
      outcome?: string | null;
      isMeaningfulProgress?: boolean;
      reason: string;
      rowVersion: number;
    } & LinkInput,
  ) {
    const repo = this.repo();
    const current = await repo.findActivityById(input.id);
    if (!current || current.archived_at) {
      throw new AppError('NOT_FOUND', '找不到这条跟进记录。请刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const next = {
      type: input.type ?? current.type,
      occurredAt: input.occurredAt ?? current.occurred_at,
      organizationUnitId:
        input.organizationUnitId === undefined
          ? current.organization_unit_id
          : input.organizationUnitId,
      contactId: input.contactId === undefined ? current.contact_id : input.contactId,
      opportunityId:
        input.opportunityId === undefined ? current.opportunity_id : input.opportunityId,
      subject: input.subject === undefined ? current.subject : input.subject.trim(),
      content: input.content === undefined ? current.content : input.content,
      outcome: input.outcome === undefined ? current.outcome : input.outcome?.trim() || null,
      meaningful:
        input.isMeaningfulProgress === undefined
          ? current.is_meaningful_progress
          : input.isMeaningfulProgress
            ? 1
            : 0,
    };
    if (next.meaningful === 1 && !next.opportunityId) {
      next.meaningful = 0;
    }

    const update = this.db
      .prepare(
        `UPDATE activity SET type = ?, occurred_at = ?, organization_unit_id = ?, contact_id = ?,
           opportunity_id = ?, subject = ?,
           content = ?, outcome = ?, is_meaningful_progress = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
      )
      .bind(
        next.type,
        next.occurredAt,
        next.organizationUnitId,
        next.contactId,
        next.opportunityId,
        next.subject,
        next.content,
        next.outcome,
        next.meaningful,
        input.now,
        input.id,
        input.rowVersion,
      );
    const operationId = crypto.randomUUID();
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'activity.correct',
      entityType: 'activity',
      entityId: current.id,
      before: activitySnapshot(current),
      after: activityStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { operationId },
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN activity a ON a.id = ?',
        params: [input.id],
      },
    });
    const derivedUpdates: D1PreparedStatement[] = [];
    for (const oppId of new Set([current.opportunity_id, next.opportunityId])) {
      if (oppId) {
        derivedUpdates.push(...this.deriveOppUpdates(oppId, input, operationId));
      }
    }
    for (const contactId of new Set([current.contact_id, next.contactId])) {
      if (contactId) {
        derivedUpdates.push(...this.deriveContactUpdates(contactId, input, operationId));
      }
    }
    await runGuardedBatch(this.db, [
      update,
      this.db.prepare(audit.sql).bind(...audit.params),
      ...derivedUpdates,
    ]);
    return this.getActivity(input.id);
  }

  async archiveActivity(
    input: ServiceBase & { id: number; rowVersion: number; restore: boolean; reason: string },
  ) {
    const current = await this.repo().findActivityById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这条跟进记录。请刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const update = this.db
      .prepare(
        `UPDATE activity SET archived_at = ?, archived_by_account_id = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        input.restore ? null : input.now,
        input.restore ? null : input.actor.id,
        input.now,
        input.id,
        input.rowVersion,
      );
    const operationId = crypto.randomUUID();
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: input.restore ? 'activity.restore' : 'activity.archive',
      entityType: 'activity',
      entityId: current.id,
      before: activitySnapshot(current),
      after: activityStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { operationId },
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN activity a ON a.id = ?',
        params: [input.id],
      },
    });
    const derived: D1PreparedStatement[] = [];
    if (current.opportunity_id) {
      derived.push(...this.deriveOppUpdates(current.opportunity_id, input, operationId));
    }
    if (current.contact_id) {
      derived.push(...this.deriveContactUpdates(current.contact_id, input, operationId));
    }
    await runGuardedBatch(this.db, [
      update,
      this.db.prepare(audit.sql).bind(...audit.params),
      ...derived,
    ]);
    return this.getActivity(input.id);
  }

  async validateAssignee(assigneeAccountId: number): Promise<void> {
    const active = await this.repo().accountIsActive(assigneeAccountId);
    if (!active) {
      throw new AppError('ASSIGNEE_INACTIVE', '这个执行人账号已停用，请改成在用的同事');
    }
  }
}
