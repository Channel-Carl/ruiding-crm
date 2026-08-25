import type { ActivityType, TaskPriority } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { auditStatement } from '../../db/transaction/audit-and-settings';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  activitySortColumn,
  WorkRepository,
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
  researchProjectId?: number | null;
  procurementNeedId?: number | null;
  opportunityId?: number | null;
}

export function toPublicActivity(row: ActivityRow) {
  return {
    id: row.id,
    type: row.type as ActivityType,
    occurredAt: row.occurred_at,
    organizationUnitId: row.organization_unit_id,
    contactId: row.contact_id,
    researchProjectId: row.research_project_id,
    procurementNeedId: row.procurement_need_id,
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

function assertHasLink(input: LinkInput): void {
  const has =
    !!input.organizationUnitId ||
    !!input.contactId ||
    !!input.researchProjectId ||
    !!input.procurementNeedId ||
    !!input.opportunityId;
  if (!has) {
    throw new AppError('ACTIVITY_BUSINESS_LINK_REQUIRED', '跟进必须至少关联一个业务对象');
  }
}

function assertMeaningfulNeedsOpportunity(
  meaningful: boolean,
  opportunityId: number | null | undefined,
): void {
  if (meaningful && !opportunityId) {
    throw new AppError('ACTIVITY_MEANINGFUL_OPPORTUNITY_REQUIRED', '有意义推进必须关联商机');
  }
}

export class ActivityService {
  constructor(private readonly db: D1Database) {}

  private repo(): WorkRepository {
    return new WorkRepository(this.db);
  }

  private deriveOppUpdate(opportunityId: number, now: string): D1PreparedStatement {
    return this.db
      .prepare(
        `UPDATE opportunity SET
           last_meaningful_activity_at = (
             SELECT MAX(value) FROM (
               SELECT MAX(occurred_at) AS value FROM activity
                 WHERE opportunity_id = ? AND is_meaningful_progress = 1 AND archived_at IS NULL
               UNION ALL
               SELECT MAX(changed_at) AS value FROM opportunity_stage_history WHERE opportunity_id = ?
             )
           ), updated_at = ? WHERE id = ?`,
      )
      .bind(opportunityId, opportunityId, now, opportunityId);
  }

  private deriveContactUpdate(contactId: number, now: string): D1PreparedStatement {
    return this.db
      .prepare(
        `UPDATE contact SET last_contact_at = (
           SELECT MAX(occurred_at) FROM activity WHERE contact_id = ? AND archived_at IS NULL
         ), updated_at = ? WHERE id = ?`,
      )
      .bind(contactId, now, contactId);
  }

  async createActivity(
    input: ServiceBase & {
      type: ActivityType;
      occurredAt: string;
      subject: string;
      content: string;
      outcome?: string | null;
      isMeaningfulProgress?: boolean;
      createTask?: {
        title: string;
        description?: string | null;
        assigneeAccountId?: number;
        dueAt: string;
        priority?: TaskPriority;
      } | null;
    } & LinkInput,
  ) {
    assertHasLink(input);
    assertMeaningfulNeedsOpportunity(!!input.isMeaningfulProgress, input.opportunityId);
    if (input.createTask) {
      await this.validateAssignee(input.createTask.assigneeAccountId ?? input.actor.id);
    }
    const meaningful = input.isMeaningfulProgress ? 1 : 0;

    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO activity (
             type, occurred_at, organization_unit_id, contact_id, research_project_id,
             procurement_need_id, opportunity_id, subject, content, outcome,
             is_meaningful_progress, created_by_account_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.type,
          input.occurredAt,
          input.organizationUnitId ?? null,
          input.contactId ?? null,
          input.researchProjectId ?? null,
          input.procurementNeedId ?? null,
          input.opportunityId ?? null,
          input.subject.trim(),
          input.content,
          input.outcome?.trim() || null,
          meaningful,
          input.actor.id,
          input.now,
          input.now,
        ),
    ];
    const createAudit = auditStatement({
      accountId: input.actor.id,
      action: 'activity.create',
      entityType: 'activity',
      entityId: null,
      after: { subject: input.subject.trim(), type: input.type, meaningful },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    statements.push(this.db.prepare(createAudit.sql).bind(...createAudit.params));
    if (input.opportunityId && meaningful === 1) {
      // The activity insert above already carries the new max; recompute defensively.
      statements.push(this.deriveOppUpdate(input.opportunityId, input.now));
    }
    if (input.contactId) {
      statements.push(this.deriveContactUpdate(input.contactId, input.now));
    }
    const results = await this.db.batch(statements);
    const activityId = Number(results[0]?.meta.last_row_id ?? 0);

    // Linked task creation stays inside the same logical unit: a failure in the
    // first batch rolls everything back; the second batch only runs on success
    // and its own failure surfaces as an error so callers can retry cleanly.
    if (input.createTask) {
      await this.db
        .prepare(
          `INSERT INTO task (
             title, description, assignee_account_id, due_at, priority,
             organization_unit_id, contact_id, procurement_need_id, opportunity_id,
             source_activity_id, created_by_account_id, created_at, updated_at
           )
           SELECT ?, ?, ?, ?, ?, organization_unit_id, contact_id, procurement_need_id, opportunity_id,
             id, ?, ?, ?
           FROM activity WHERE id = ?`,
        )
        .bind(
          input.createTask.title.trim(),
          input.createTask.description ?? null,
          input.createTask.assigneeAccountId ?? input.actor.id,
          input.createTask.dueAt,
          input.createTask.priority ?? 'normal',
          input.actor.id,
          input.now,
          input.now,
          activityId,
        )
        .run();
    }
    const row = await this.repo().findActivityById(activityId);
    return toPublicActivity(row!);
  }

  async getActivity(id: number) {
    const row = await this.repo().findActivityById(id);
    if (!row) {
      throw new AppError('NOT_FOUND', '跟进记录不存在');
    }
    return toPublicActivity(row);
  }

  async listActivities(input: {
    organizationUnitId?: number;
    contactId?: number;
    researchProjectId?: number;
    procurementNeedId?: number;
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
    return { items: rows.map(toPublicActivity), page: input.page, pageSize: input.pageSize, total };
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
      throw new AppError('NOT_FOUND', '跟进记录不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const next = {
      type: input.type ?? current.type,
      occurredAt: input.occurredAt ?? current.occurred_at,
      organizationUnitId:
        input.organizationUnitId === undefined ? current.organization_unit_id : input.organizationUnitId,
      contactId: input.contactId === undefined ? current.contact_id : input.contactId,
      researchProjectId:
        input.researchProjectId === undefined ? current.research_project_id : input.researchProjectId,
      procurementNeedId:
        input.procurementNeedId === undefined ? current.procurement_need_id : input.procurementNeedId,
      opportunityId: input.opportunityId === undefined ? current.opportunity_id : input.opportunityId,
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
    assertHasLink(next);
    assertMeaningfulNeedsOpportunity(next.meaningful === 1, next.opportunityId);

    const updateResult = await this.db
      .prepare(
        `UPDATE activity SET type = ?, occurred_at = ?, organization_unit_id = ?, contact_id = ?,
           research_project_id = ?, procurement_need_id = ?, opportunity_id = ?, subject = ?,
           content = ?, outcome = ?, is_meaningful_progress = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
      )
      .bind(
        next.type,
        next.occurredAt,
        next.organizationUnitId,
        next.contactId,
        next.researchProjectId,
        next.procurementNeedId,
        next.opportunityId,
        next.subject,
        next.content,
        next.outcome,
        next.meaningful,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();
    if ((updateResult.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const audit = auditStatement({
      accountId: input.actor.id,
      action: 'activity.correct',
      entityType: 'activity',
      entityId: current.id,
      before: { subject: current.subject, occurredAt: current.occurred_at },
      after: { subject: next.subject, occurredAt: next.occurredAt },
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    const derivedUpdates: D1PreparedStatement[] = [];
    for (const oppId of [current.opportunity_id, next.opportunityId]) {
      if (oppId && !derivedUpdates.some(() => false)) {
        derivedUpdates.push(this.deriveOppUpdate(oppId, input.now));
      }
    }
    for (const contactId of [current.contact_id, next.contactId]) {
      if (contactId) {
        derivedUpdates.push(this.deriveContactUpdate(contactId, input.now));
      }
    }
    await this.db.batch([this.db.prepare(audit.sql).bind(...audit.params), ...derivedUpdates]);
    return this.getActivity(input.id);
  }

  async archiveActivity(
    input: ServiceBase & { id: number; rowVersion: number; restore: boolean; reason: string },
  ) {
    const current = await this.repo().findActivityById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '跟进记录不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const result = await this.db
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
      )
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const audit = auditStatement({
      accountId: input.actor.id,
      action: input.restore ? 'activity.restore' : 'activity.archive',
      entityType: 'activity',
      entityId: current.id,
      before: { archivedAt: current.archived_at },
      after: { archivedAt: input.restore ? null : input.now },
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    const derived: D1PreparedStatement[] = [];
    if (current.opportunity_id) {
      derived.push(this.deriveOppUpdate(current.opportunity_id, input.now));
    }
    if (current.contact_id) {
      derived.push(this.deriveContactUpdate(current.contact_id, input.now));
    }
    await this.db.batch([this.db.prepare(audit.sql).bind(...audit.params), ...derived]);
    return this.getActivity(input.id);
  }

  async validateAssignee(assigneeAccountId: number): Promise<void> {
    const active = await this.repo().accountIsActive(assigneeAccountId);
    if (!active) {
      throw new AppError('ASSIGNEE_INACTIVE', '待办执行人必须是启用状态的账号');
    }
  }
}
