import { SERVICE_STATUS_LABELS, labelOf, type ChargeType, type ServiceCaseStatus, type ServiceCaseType, type TaskPriority } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText, firstAssetId } from '../../lib/form-defaults';
import { auditStatement } from '../../db/transaction/audit-and-settings';
import { escapeLike } from '../../lib/query';
import { allocateServiceCaseNo } from '../../db/transaction/business-number';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  ServiceCaseRepository,
  type ServiceCaseRow,
  serviceCaseSortColumn,
} from '../../db/repositories/service-case.repository';

export interface ServiceBase {
  actor: AccountRow;
  now: string;
  requestId: string;
  ipHash: string | null;
}

const ALLOWED: Record<string, ServiceCaseStatus[]> = {
  new: ['diagnosing', 'waiting_customer', 'waiting_part', 'scheduled', 'in_progress', 'cancelled'],
  diagnosing: ['waiting_customer', 'waiting_part', 'scheduled', 'in_progress', 'cancelled'],
  waiting_customer: ['diagnosing', 'in_progress', 'cancelled'],
  waiting_part: ['diagnosing', 'in_progress', 'cancelled'],
  scheduled: ['diagnosing', 'in_progress', 'cancelled'],
  in_progress: ['waiting_customer', 'waiting_part', 'scheduled', 'diagnosing', 'resolved', 'cancelled'],
  resolved: ['closed'],
  closed: [],
  cancelled: [],
};

export function toPublicServiceCase(row: ServiceCaseRow) {
  return {
    id: row.id,
    caseNo: row.case_no,
    assetId: row.asset_id,
    relatedCaseId: row.related_case_id,
    reportedByContactId: row.reported_by_contact_id,
    type: row.type as ServiceCaseType,
    priority: row.priority as TaskPriority,
    status: row.status as ServiceCaseStatus,
    subject: row.subject,
    problemDescription: row.problem_description,
    ownerAccountId: row.owner_account_id,
    reportedAt: row.reported_at,
    scheduledAt: row.scheduled_at,
    province: row.province ?? null,
    city: row.city ?? null,
    address: row.address ?? null,
    isOnline: row.is_online === null ? null : row.is_online === 1,
    resolvedAt: row.resolved_at,
    closedAt: row.closed_at,
    chargeType: row.charge_type as ChargeType,
    estimatedFeeCents: row.estimated_fee_cents,
    actualFeeCents: row.actual_fee_cents,
    resolution: row.resolution,
    cancelReason: row.cancel_reason,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    assetName: row.asset_brand && row.asset_model ? `${row.asset_brand} ${row.asset_model}` : row.asset_brand ?? row.asset_model ?? null,
    serialNo: row.asset_serial_no ?? null,
  };
}

export class ServiceCaseService {
  constructor(private readonly db: D1Database) {}

  private repo(): ServiceCaseRepository {
    return new ServiceCaseRepository(this.db);
  }

  private async schedulingWarnings(
    ownerAccountId: number,
    scheduledAt: string | null | undefined,
    excludeId?: number,
  ): Promise<string[]> {
    if (!scheduledAt) return [];
    const day = scheduledAt.slice(0, 10);
    const rows = await this.db
      .prepare(
        `SELECT case_no, subject FROM service_case
         WHERE owner_account_id = ?
           AND scheduled_at IS NOT NULL
           AND date(scheduled_at) = date(?)
           AND status NOT IN ('closed', 'cancelled', 'resolved')
           AND archived_at IS NULL
           AND (? IS NULL OR id != ?)
         LIMIT 5`,
      )
      .bind(ownerAccountId, day, excludeId ?? null, excludeId ?? null)
      .all<{ case_no: string; subject: string }>();
    return (rows.results ?? []).map((row) => `同日已有预约：${row.case_no} ${row.subject}`);
  }

  private audit(input: ServiceBase & {
    action: string;
    entityId: number;
    before?: unknown;
    after?: unknown;
    reason?: string | null;
  }) {
    return auditStatement({
      accountId: input.actor.id,
      action: input.action,
      entityType: 'service_case',
      entityId: input.entityId,
      before: input.before,
      after: input.after,
      reason: input.reason ?? null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
  }

  private async loadMutable(id: number, rowVersion: number): Promise<ServiceCaseRow> {
    const row = await this.repo().findById(id);
    if (!row || row.archived_at) throw new AppError('NOT_FOUND', '售后事件不存在');
    if (row.row_version !== rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    return row;
  }

  private assertEditable(row: ServiceCaseRow) {
    if (row.status === 'closed' || row.status === 'cancelled') {
      throw new AppError('SERVICE_CLOSED_IMMUTABLE', '已结案或已取消的售后事件不可修改');
    }
  }

  async list(input: {
    q?: string;
    status?: ServiceCaseStatus;
    priority?: TaskPriority;
    ownerAccountId?: number;
    assetId?: number;
    installedOrganizationUnitId?: number;
    type?: ServiceCaseType;
    chargeType?: ChargeType;
    scheduledFrom?: string;
    scheduledTo?: string;
    reportedFrom?: string;
    reportedTo?: string;
    overdue?: boolean;
    archived?: boolean;
    done?: boolean;
    sort?: string;
    page: number;
    pageSize: number;
    nowIso: string;
  }) {
    const { rows, total } = await this.repo().list({
      ...input,
      q: input.q ? escapeLike(input.q.trim()) : undefined,
      sortColumn: serviceCaseSortColumn(input.sort),
    });
    return { items: rows.map(toPublicServiceCase), page: input.page, pageSize: input.pageSize, total };
  }

  async get(id: number) {
    const row = await this.repo().findById(id);
    if (!row) throw new AppError('NOT_FOUND', '售后事件不存在');
    return toPublicServiceCase(row);
  }

  async create(
    input: ServiceBase & {
      assetId?: number;
      relatedCaseId?: number | null;
      reportedByContactId?: number | null;
      type?: ServiceCaseType;
      priority?: TaskPriority;
      subject?: string;
      problemDescription?: string;
      ownerAccountId?: number;
      scheduledAt?: string | null;
      province?: string | null;
      city?: string | null;
      address?: string | null;
      isOnline?: boolean | null;
    },
  ) {
    const assetId = input.assetId ?? (await firstAssetId(this.db));
    const caseType = input.type ?? 'other';
    const subject = defaultText(input.subject, '未填主题');
    const problemDescription = defaultText(input.problemDescription, '—');
    const asset = await this.db.prepare('SELECT id FROM asset WHERE id = ?').bind(assetId).first();
    if (!asset) throw new AppError('NOT_FOUND', '设备不存在');
    const caseNo = await allocateServiceCaseNo(this.db, input.now);
    const owner = input.ownerAccountId ?? input.actor.id;
    const isOnline =
      input.isOnline === undefined || input.isOnline === null ? null : input.isOnline ? 1 : 0;
    const insert = await this.db
      .prepare(
        `INSERT INTO service_case (
           case_no, asset_id, related_case_id, reported_by_contact_id, type, priority, status,
           subject, problem_description, owner_account_id, reported_at, scheduled_at,
           province, city, address, is_online, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        caseNo,
        assetId,
        input.relatedCaseId ?? null,
        input.reportedByContactId ?? null,
        caseType,
        input.priority ?? 'normal',
        subject,
        problemDescription,
        owner,
        input.now,
        input.scheduledAt ?? null,
        input.province?.trim() || null,
        input.city?.trim() || null,
        input.address?.trim() || null,
        isOnline,
        input.now,
        input.now,
      )
      .run();
    const id = Number(insert.meta.last_row_id);
    const audit = this.audit({ ...input, action: 'service_case.create', entityId: id, after: { caseNo } });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    const assetOrg = await this.db
      .prepare('SELECT installed_organization_unit_id FROM asset WHERE id = ?')
      .bind(assetId)
      .first<{ installed_organization_unit_id: number }>();
    await this.db
      .prepare(
        `INSERT INTO task (title, assignee_account_id, due_at, status, service_case_id, organization_unit_id,
           created_by_account_id, created_at, updated_at)
         VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
      )
      .bind(
        `售后：${subject}`,
        owner,
        input.scheduledAt ?? input.now,
        id,
        assetOrg?.installed_organization_unit_id ?? null,
        input.actor.id,
        input.now,
        input.now,
      )
      .run();
    const warnings = await this.schedulingWarnings(owner, input.scheduledAt ?? null);
    return { ...(await this.get(id)), schedulingWarnings: warnings.length ? warnings : undefined };
  }

  async patch(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      type?: ServiceCaseType;
      priority?: TaskPriority;
      subject?: string;
      problemDescription?: string;
      ownerAccountId?: number;
      scheduledAt?: string | null;
      province?: string | null;
      city?: string | null;
      address?: string | null;
      isOnline?: boolean | null;
      chargeType?: ChargeType;
      estimatedFeeCents?: number | null;
      actualFeeCents?: number | null;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    this.assertEditable(current);
    const isOnline =
      input.isOnline === undefined
        ? null
        : input.isOnline === null
          ? null
          : input.isOnline
            ? 1
            : 0;
    const result = await this.db
      .prepare(
        `UPDATE service_case SET
           type = COALESCE(?, type), priority = COALESCE(?, priority),
           subject = COALESCE(?, subject), problem_description = COALESCE(?, problem_description),
           owner_account_id = COALESCE(?, owner_account_id),
           scheduled_at = CASE WHEN ? = 1 THEN ? ELSE scheduled_at END,
           province = COALESCE(?, province), city = COALESCE(?, city), address = COALESCE(?, address),
           is_online = COALESCE(?, is_online),
           charge_type = COALESCE(?, charge_type), estimated_fee_cents = COALESCE(?, estimated_fee_cents),
           actual_fee_cents = COALESCE(?, actual_fee_cents), updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        input.type ?? null,
        input.priority ?? null,
        input.subject?.trim() ?? null,
        input.problemDescription?.trim() ?? null,
        input.ownerAccountId ?? null,
        input.scheduledAt === undefined ? 0 : 1,
        input.scheduledAt === undefined ? null : input.scheduledAt,
        input.province === undefined ? null : input.province?.trim() || null,
        input.city === undefined ? null : input.city?.trim() || null,
        input.address === undefined ? null : input.address?.trim() || null,
        isOnline,
        input.chargeType ?? null,
        input.estimatedFeeCents === undefined ? null : input.estimatedFeeCents,
        input.actualFeeCents === undefined ? null : input.actualFeeCents,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();
    if ((result.meta.changes ?? 0) === 0) throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    const audit = this.audit({ ...input, action: 'service_case.patch', entityId: input.id });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    const nextOwner = input.ownerAccountId ?? current.owner_account_id;
    const nextScheduled = input.scheduledAt === undefined ? current.scheduled_at : input.scheduledAt;
    const warnings = await this.schedulingWarnings(nextOwner, nextScheduled, input.id);
    return { ...(await this.get(input.id)), schedulingWarnings: warnings.length ? warnings : undefined };
  }

  async changeStatus(
    input: ServiceBase & { id: number; rowVersion: number; toStatus: ServiceCaseStatus; reason?: string },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    const allowed = ALLOWED[current.status] ?? [];
    if (!allowed.includes(input.toStatus)) {
      throw new AppError('SERVICE_STATUS_TRANSITION_INVALID', `不能从「${labelOf(SERVICE_STATUS_LABELS, current.status)}」变更为「${labelOf(SERVICE_STATUS_LABELS, input.toStatus)}」`);
    }
    if (input.toStatus === 'cancelled' && !input.reason?.trim()) {
      throw new AppError('VALIDATION_ERROR', '取消必须填写原因');
    }
    const result = await this.db
      .prepare(
        `UPDATE service_case SET status = ?, cancel_reason = CASE WHEN ? = 'cancelled' THEN ? ELSE cancel_reason END,
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(input.toStatus, input.toStatus, input.reason ?? null, input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    const audit = this.audit({
      ...input,
      action: 'service_case.change_status',
      entityId: input.id,
      reason: input.reason ?? null,
    });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    return this.get(input.id);
  }

  async resolve(
    input: ServiceBase & { id: number; rowVersion: number; resolution: string; resolvedAt?: string },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status === 'closed' || current.status === 'cancelled') {
      throw new AppError('SERVICE_CLOSED_IMMUTABLE', '已结案事件不可再解决');
    }
    const allowed = ALLOWED[current.status] ?? [];
    if (!allowed.includes('resolved')) {
      throw new AppError(
        'SERVICE_STATUS_TRANSITION_INVALID',
        `不能从「${labelOf(SERVICE_STATUS_LABELS, current.status)}」直接标记为已解决`,
      );
    }
    const chargeType = current.charge_type === 'undecided' ? 'free_service' : current.charge_type;
    const resolvedAt = input.resolvedAt ?? input.now;
    const result = await this.db
      .prepare(
        `UPDATE service_case SET status='resolved', resolution=?, resolved_at=?, charge_type=?, updated_at=?, row_version=row_version+1
         WHERE id=? AND row_version=?`,
      )
      .bind(input.resolution.trim(), resolvedAt, chargeType, input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    const audit = this.audit({ ...input, action: 'service_case.resolve', entityId: input.id });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    await this.completeRelatedTasks(input.id, input.now);
    return this.get(input.id);
  }

  async close(input: ServiceBase & { id: number; rowVersion: number; confirmedComplete: true }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'resolved') {
      throw new AppError('SERVICE_STATUS_TRANSITION_INVALID', '只有已解决状态可结案');
    }
    const result = await this.db
      .prepare(
        `UPDATE service_case SET status='closed', closed_at=?, updated_at=?, row_version=row_version+1
         WHERE id=? AND row_version=?`,
      )
      .bind(input.now, input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    const audit = this.audit({
      ...input,
      action: 'service_case.close',
      entityId: input.id,
      reason: '用户确认处理结果、费用和客户确认已补齐',
    });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    await this.completeRelatedTasks(input.id, input.now);
    return this.get(input.id);
  }

  private async completeRelatedTasks(serviceCaseId: number, now: string) {
    await this.db
      .prepare(
        `UPDATE task SET status = 'completed', completed_at = ?, updated_at = ?, row_version = row_version + 1
         WHERE service_case_id = ? AND status = 'pending' AND archived_at IS NULL`,
      )
      .bind(now, now, serviceCaseId)
      .run();
  }

  async cancel(input: ServiceBase & { id: number; rowVersion: number; reason: string }) {
    return this.changeStatus({ ...input, toStatus: 'cancelled', reason: input.reason });
  }

  async createFollowUp(
    input: ServiceBase & { id: number; rowVersion: number; subject: string; problemDescription: string },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'closed' && current.status !== 'cancelled') {
      throw new AppError('SERVICE_FOLLOW_UP_REQUIRED', '只有已结案或已取消的事件可创建关联复发');
    }
    return this.create({
      ...input,
      assetId: current.asset_id,
      relatedCaseId: current.id,
      type: current.type as ServiceCaseType,
      subject: input.subject,
      problemDescription: input.problemDescription,
      ownerAccountId: current.owner_account_id,
    });
  }

  async archive(input: ServiceBase & { id: number; rowVersion: number; reason: string }) {
    const _current = await this.loadMutable(input.id, input.rowVersion);
    const result = await this.db
      .prepare(
        `UPDATE service_case SET archived_at=?, archived_by_account_id=?, updated_at=?, row_version=row_version+1
         WHERE id=? AND row_version=?`,
      )
      .bind(input.now, input.actor.id, input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    const audit = this.audit({ ...input, action: 'service_case.archive', entityId: input.id, reason: input.reason });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    return this.get(input.id);
  }

  async restore(input: ServiceBase & { id: number; rowVersion: number; reason: string }) {
    const row = await this.repo().findById(input.id);
    if (!row || !row.archived_at) throw new AppError('NOT_FOUND', '售后事件不存在或未归档');
    if (row.row_version !== input.rowVersion) throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    await this.db
      .prepare(
        `UPDATE service_case SET archived_at=NULL, archived_by_account_id=NULL, updated_at=?, row_version=row_version+1
         WHERE id=? AND row_version=?`,
      )
      .bind(input.now, input.id, input.rowVersion)
      .run();
    const audit = this.audit({ ...input, action: 'service_case.restore', entityId: input.id, reason: input.reason });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    return this.get(input.id);
  }

  async listActions(serviceCaseId: number) {
    const rows = await this.db
      .prepare(
        `SELECT * FROM service_action WHERE service_case_id = ? ORDER BY action_at DESC, id DESC`,
      )
      .bind(serviceCaseId)
      .all();
    return {
      items: rows.results.map((row: Record<string, unknown>) => ({
        id: row.id as number,
        serviceCaseId: row.service_case_id as number,
        actionAt: row.action_at as string,
        handlerAccountId: row.handler_account_id as number,
        actionType: row.action_type as string,
        description: row.description as string,
        result: row.result as string | null,
        nextAction: row.next_action as string | null,
        voidedAt: row.voided_at as string | null,
        voidReason: row.void_reason as string | null,
        createdAt: row.created_at as string,
      })),
    };
  }

  async createAction(
    input: ServiceBase & {
      serviceCaseId: number;
      actionAt: string;
      actionType: string;
      description: string;
      result?: string | null;
      nextAction?: string | null;
      createTask?: { title: string; dueAt: string; assigneeAccountId?: number } | null;
    },
  ) {
    const current = await this.repo().findById(input.serviceCaseId);
    if (!current || current.archived_at) throw new AppError('NOT_FOUND', '售后事件不存在');
    this.assertEditable(current);
    const statements = [
      this.db
        .prepare(
          `INSERT INTO service_action (service_case_id, action_at, handler_account_id, action_type, description, result, next_action, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.serviceCaseId,
          input.actionAt,
          input.actor.id,
          input.actionType,
          input.description.trim(),
          input.result ?? null,
          input.nextAction ?? null,
          input.now,
        ),
    ];
    const results = await this.db.batch(statements);
    const actionId = Number(results[0]?.meta.last_row_id ?? 0);
    if (input.createTask) {
      const asset = await this.db
        .prepare('SELECT installed_organization_unit_id FROM asset WHERE id = ?')
        .bind(current.asset_id)
        .first<{ installed_organization_unit_id: number }>();
      await this.db
        .prepare(
          `INSERT INTO task (title, assignee_account_id, due_at, status, service_case_id, organization_unit_id,
             created_by_account_id, created_at, updated_at)
           VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.createTask.title.trim(),
          input.createTask.assigneeAccountId ?? input.actor.id,
          input.createTask.dueAt,
          input.serviceCaseId,
          asset?.installed_organization_unit_id ?? null,
          input.actor.id,
          input.now,
          input.now,
        )
        .run();
    }
    const audit = this.audit({
      ...input,
      action: 'service_action.create',
      entityId: input.serviceCaseId,
      after: { actionId },
    });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    return this.listActions(input.serviceCaseId);
  }

  async voidAction(input: ServiceBase & { actionId: number; reason: string }) {
    const row = await this.db
      .prepare('SELECT * FROM service_action WHERE id = ?')
      .bind(input.actionId)
      .first<{ id: number; voided_at: string | null; service_case_id: number }>();
    if (!row) throw new AppError('NOT_FOUND', '处理记录不存在');
    if (row.voided_at) throw new AppError('SERVICE_ACTION_ALREADY_VOIDED', '处理记录已作废');
    await this.db
      .prepare(
        `UPDATE service_action SET voided_at=?, voided_by_account_id=?, void_reason=? WHERE id=? AND voided_at IS NULL`,
      )
      .bind(input.now, input.actor.id, input.reason.trim(), input.actionId)
      .run();
    const audit = this.audit({
      ...input,
      action: 'service_action.void',
      entityId: row.service_case_id,
      reason: input.reason,
    });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    return this.listActions(row.service_case_id);
  }

  async listParts(serviceCaseId: number) {
    const rows = await this.db
      .prepare(`SELECT * FROM service_part WHERE service_case_id = ? ORDER BY id`)
      .bind(serviceCaseId)
      .all();
    return {
      items: rows.results.map((row: Record<string, unknown>) => ({
        id: row.id as number,
        serviceCaseId: row.service_case_id as number,
        productId: row.product_id as number | null,
        partName: row.part_name as string,
        quantity: row.quantity as number,
        unitPriceCents: row.unit_price_cents as number,
        amountCents: row.amount_cents as number,
        remark: row.remark as string | null,
        createdAt: row.created_at as string,
        updatedAt: row.updated_at as string,
      })),
    };
  }

  async upsertPart(
    input: ServiceBase & {
      serviceCaseId: number;
      partId?: number;
      productId?: number | null;
      partName: string;
      quantity: number;
      unitPriceCents: number;
      remark?: string | null;
    },
  ) {
    const current = await this.repo().findById(input.serviceCaseId);
    if (!current || current.archived_at) throw new AppError('NOT_FOUND', '售后事件不存在');
    this.assertEditable(current);
    const amount = input.quantity * input.unitPriceCents;
    if (input.partId) {
      await this.db
        .prepare(
          `UPDATE service_part SET product_id=?, part_name=?, quantity=?, unit_price_cents=?, amount_cents=?, remark=?, updated_at=?
           WHERE id=? AND service_case_id=?`,
        )
        .bind(
          input.productId ?? null,
          input.partName.trim(),
          input.quantity,
          input.unitPriceCents,
          amount,
          input.remark ?? null,
          input.now,
          input.partId,
          input.serviceCaseId,
        )
        .run();
    } else {
      await this.db
        .prepare(
          `INSERT INTO service_part (service_case_id, product_id, part_name, quantity, unit_price_cents, amount_cents, remark, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.serviceCaseId,
          input.productId ?? null,
          input.partName.trim(),
          input.quantity,
          input.unitPriceCents,
          amount,
          input.remark ?? null,
          input.now,
          input.now,
        )
        .run();
    }
    return this.listParts(input.serviceCaseId);
  }

  async deletePart(input: ServiceBase & { serviceCaseId: number; partId: number }) {
    const current = await this.repo().findById(input.serviceCaseId);
    if (!current) throw new AppError('NOT_FOUND', '售后事件不存在');
    this.assertEditable(current);
    await this.db
      .prepare('DELETE FROM service_part WHERE id=? AND service_case_id=?')
      .bind(input.partId, input.serviceCaseId)
      .run();
    return this.listParts(input.serviceCaseId);
  }
}
