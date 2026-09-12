import {
  SERVICE_STATUS_LABELS,
  beijingCalendarDate,
  beijingDayBoundsFromUtc,
  labelOf,
  type ChargeType,
  type ServiceCaseStatus,
  type ServiceCaseType,
  type TaskPriority,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import { auditStatement, guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import { runGuardedBatch } from '../../db/transaction/guarded-batch';
import { escapeLike } from '../../lib/query';
import { allocateServiceCaseNo } from '../../db/transaction/business-number';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  ServiceCaseRepository,
  type ServiceCaseAssetContextRow,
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
  in_progress: [
    'waiting_customer',
    'waiting_part',
    'scheduled',
    'diagnosing',
    'resolved',
    'cancelled',
  ],
  resolved: ['closed'],
  closed: [],
  cancelled: [],
};

export function toPublicServiceCase(
  row: ServiceCaseRow,
  contexts: ServiceCaseAssetContextRow[] = [],
) {
  const assets = contexts.map((item) => ({
    assetId: item.asset_id,
    brand: item.brand,
    model: item.model,
    serialNo: item.serial_no,
    contractId: item.contract_id,
    contractNo: item.contract_no,
  }));
  const contracts = [
    ...new Map(
      contexts
        .filter((item) => item.contract_id && item.contract_no)
        .map((item) => [
          item.contract_id as number,
          {
            contractId: item.contract_id as number,
            contractNo: item.contract_no as string,
            buyerName: item.buyer_name,
            endUserName: item.end_user_name,
          },
        ]),
    ).values(),
  ];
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
    assets,
    contracts,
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
    assetName:
      row.asset_brand && row.asset_model
        ? `${row.asset_brand} ${row.asset_model}`
        : (row.asset_brand ?? row.asset_model ?? null),
    serialNo: row.asset_serial_no ?? null,
  };
}

export class ServiceCaseService {
  constructor(private readonly db: D1Database) {}

  async stats(nowIso: string) {
    const now = new Date(nowIso);
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((part) => part.type === type)?.value ?? 0);
    const year = value('year');
    const month = value('month');
    const day = value('day');
    const shanghaiMidnightUtc = Date.UTC(year, month - 1, day) - 8 * 60 * 60 * 1000;
    const weekday = new Date(shanghaiMidnightUtc + 8 * 60 * 60 * 1000).getUTCDay() || 7;
    const weekStartMs = shanghaiMidnightUtc - (weekday - 1) * 24 * 60 * 60 * 1000;
    const dayStart = new Date(shanghaiMidnightUtc);
    const weekStart = new Date(weekStartMs);
    const stats = await this.repo().stats({
      todayStart: dayStart.toISOString(),
      todayEnd: new Date(shanghaiMidnightUtc + 24 * 60 * 60 * 1000 - 1).toISOString(),
      weekStart: weekStart.toISOString(),
      weekEnd: new Date(weekStartMs + 7 * 24 * 60 * 60 * 1000 - 1).toISOString(),
    });
    const short = (date: Date) => {
      const local = new Date(date.getTime() + 8 * 60 * 60 * 1000);
      return `${String(local.getUTCMonth() + 1).padStart(2, '0')}/${String(local.getUTCDate()).padStart(2, '0')}`;
    };
    return {
      ...stats,
      weekLabel: `${short(weekStart)} - ${short(new Date(weekStartMs + 6 * 24 * 60 * 60 * 1000))}`,
    };
  }

  private repo(): ServiceCaseRepository {
    return new ServiceCaseRepository(this.db);
  }

  private async schedulingWarnings(
    ownerAccountId: number,
    scheduledAt: string | null | undefined,
    excludeId?: number,
  ): Promise<string[]> {
    if (!scheduledAt) return [];
    const { startUtc, endUtc } = beijingDayBoundsFromUtc(scheduledAt);
    const rows = await this.db
      .prepare(
        `SELECT case_no, subject FROM service_case
         WHERE owner_account_id = ?
           AND scheduled_at IS NOT NULL
           AND scheduled_at >= ?
           AND scheduled_at < ?
           AND status NOT IN ('closed', 'cancelled', 'resolved')
           AND archived_at IS NULL
           AND (? IS NULL OR id != ?)
         LIMIT 5`,
      )
      .bind(ownerAccountId, startUtc, endUtc, excludeId ?? null, excludeId ?? null)
      .all<{ case_no: string; subject: string }>();
    return (rows.results ?? []).map((row) => `同日已有预约：${row.case_no} ${row.subject}`);
  }

  private audit(
    input: ServiceBase & {
      action: string;
      entityId: number;
      before?: unknown;
      after?: unknown;
      reason?: string | null;
    },
  ) {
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
    if (!row || row.archived_at)
      throw new AppError('NOT_FOUND', '找不到这条售后。请返回列表刷新后再打开。');
    if (row.row_version !== rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    return row;
  }

  private assertEditable(row: ServiceCaseRow) {
    if (row.status === 'closed' || row.status === 'cancelled') {
      throw new AppError(
        'SERVICE_CLOSED_IMMUTABLE',
        '已结案或已取消的售后不能再改。如需继续处理，请创建关联复发',
      );
    }
  }

  async list(input: {
    q?: string;
    status?: ServiceCaseStatus;
    priority?: TaskPriority;
    ownerAccountId?: number;
    assetId?: number;
    contractId?: number;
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
    const contexts = await this.repo().assetContexts(rows.map((row) => row.id));
    const byCase = new Map<number, ServiceCaseAssetContextRow[]>();
    for (const context of contexts) {
      const current = byCase.get(context.service_case_id) ?? [];
      current.push(context);
      byCase.set(context.service_case_id, current);
    }
    return {
      items: rows.map((row) => toPublicServiceCase(row, byCase.get(row.id) ?? [])),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  async get(id: number) {
    const row = await this.repo().findById(id);
    if (!row) throw new AppError('NOT_FOUND', '找不到这条售后。请返回列表刷新后再打开。');
    const contexts = await this.repo().assetContexts([id]);
    return toPublicServiceCase(row, contexts);
  }

  async assetOptions(input: {
    q?: string;
    contractId?: number;
    assetId?: number;
    page: number;
    pageSize: number;
  }) {
    const result = await this.repo().assetOptions({
      ...input,
      q: input.q ? escapeLike(input.q.trim()) : undefined,
    });
    return {
      items: result.rows.map((row) => ({
        assetId: row.asset_id,
        brand: row.brand,
        model: row.model,
        serialNo: row.serial_no,
        contractId: row.contract_id,
        contractNo: row.contract_no,
        buyerName: row.buyer_name,
        endUserName: row.end_user_name,
      })),
      page: input.page,
      pageSize: input.pageSize,
      total: result.total,
    };
  }

  private async assertAssets(assetIds: number[]) {
    const placeholders = assetIds.map(() => '?').join(',');
    const rows = await this.db
      .prepare(`SELECT id FROM asset WHERE archived_at IS NULL AND id IN (${placeholders})`)
      .bind(...assetIds)
      .all<{ id: number }>();
    if (rows.results.length !== assetIds.length) {
      throw new AppError('NOT_FOUND', '部分设备不存在或已归档，请重新选择设备');
    }
  }

  async create(
    input: ServiceBase & {
      assetId?: number;
      assetIds?: number[];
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
    const assetIds = [...new Set(input.assetIds?.length ? input.assetIds : [input.assetId!])];
    await this.assertAssets(assetIds);
    const assetId = assetIds[0]!;
    const caseType = input.type ?? 'other';
    const subject = defaultText(input.subject, '未填主题');
    const problemDescription = defaultText(input.problemDescription, '—');
    const asset = await this.db.prepare('SELECT id FROM asset WHERE id = ?').bind(assetId).first();
    if (!asset) throw new AppError('NOT_FOUND', '找不到这台设备。请返回列表刷新后再打开。');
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
    await this.db.batch(
      assetIds.map((linkedAssetId, index) =>
        this.db
          .prepare(
            `INSERT INTO service_case_asset (service_case_id, asset_id, seq_no, created_at)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(id, linkedAssetId, index + 1, input.now),
      ),
    );
    const audit = this.audit({
      ...input,
      action: 'service_case.create',
      entityId: id,
      after: { caseNo },
    });
    await this.db
      .prepare(audit.sql)
      .bind(...audit.params)
      .run();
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
    const result = await this.db
      .prepare(
        `UPDATE service_case SET
           type = COALESCE(?, type), priority = COALESCE(?, priority),
           subject = COALESCE(?, subject), problem_description = COALESCE(?, problem_description),
           owner_account_id = COALESCE(?, owner_account_id),
           scheduled_at = CASE WHEN ? = 1 THEN ? ELSE scheduled_at END,
           province = CASE WHEN ? = 1 THEN ? ELSE province END,
           city = CASE WHEN ? = 1 THEN ? ELSE city END,
           address = CASE WHEN ? = 1 THEN ? ELSE address END,
           is_online = CASE WHEN ? = 1 THEN ? ELSE is_online END,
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
        input.province === undefined ? 0 : 1,
        input.province === undefined ? null : input.province?.trim() || null,
        input.city === undefined ? 0 : 1,
        input.city === undefined ? null : input.city?.trim() || null,
        input.address === undefined ? 0 : 1,
        input.address === undefined ? null : input.address?.trim() || null,
        input.isOnline === undefined ? 0 : 1,
        input.isOnline === null ? null : input.isOnline ? 1 : 0,
        input.chargeType ?? null,
        input.estimatedFeeCents === undefined ? null : input.estimatedFeeCents,
        input.actualFeeCents === undefined ? null : input.actualFeeCents,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();
    if ((result.meta.changes ?? 0) === 0)
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    const audit = this.audit({ ...input, action: 'service_case.patch', entityId: input.id });
    await this.db
      .prepare(audit.sql)
      .bind(...audit.params)
      .run();
    const nextOwner = input.ownerAccountId ?? current.owner_account_id;
    const nextScheduled =
      input.scheduledAt === undefined ? current.scheduled_at : input.scheduledAt;
    const warnings = await this.schedulingWarnings(nextOwner, nextScheduled, input.id);
    return {
      ...(await this.get(input.id)),
      schedulingWarnings: warnings.length ? warnings : undefined,
    };
  }

  async putAssets(input: ServiceBase & { id: number; assetIds: number[]; rowVersion: number }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (['resolved', 'closed', 'cancelled'].includes(current.status)) {
      throw new AppError('SERVICE_CLOSED_IMMUTABLE', '已解决、已关闭或已取消的售后不能再调整设备');
    }
    const assetIds = [...new Set(input.assetIds)];
    await this.assertAssets(assetIds);
    const beforeContexts = await this.repo().assetContexts([input.id]);
    const statements = [
      this.db
        .prepare(
          `UPDATE service_case SET asset_id = ?, updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
        )
        .bind(assetIds[0], input.now, input.id, input.rowVersion),
      this.db.prepare('DELETE FROM service_case_asset WHERE service_case_id = ?').bind(input.id),
      ...assetIds.map((assetId, index) =>
        this.db
          .prepare(
            `INSERT INTO service_case_asset (service_case_id, asset_id, seq_no, created_at)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(input.id, assetId, index + 1, input.now),
      ),
    ];
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'service_case.assets.update',
      entityType: 'service_case',
      entityId: input.id,
      before: { assetIds: beforeContexts.map((item) => item.asset_id) },
      after: { assetIds },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'service_case', id: input.id, expectedRowVersion: input.rowVersion + 1 }],
      requireCondition: {
        sql: '(SELECT updated_at FROM service_case WHERE id = ?) = ?',
        params: [input.id, input.now],
      },
    });
    statements.push(this.db.prepare(audit.sql).bind(...audit.params));
    await runGuardedBatch(this.db, statements);
    return this.get(input.id);
  }

  async changeStatus(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      toStatus: ServiceCaseStatus;
      reason?: string;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    const allowed = ALLOWED[current.status] ?? [];
    if (!allowed.includes(input.toStatus)) {
      throw new AppError(
        'SERVICE_STATUS_TRANSITION_INVALID',
        `当前是「${labelOf(SERVICE_STATUS_LABELS, current.status)}」，不能改成「${labelOf(SERVICE_STATUS_LABELS, input.toStatus)}」。请按售后流程一步步操作`,
      );
    }
    if (input.toStatus === 'cancelled' && !input.reason?.trim()) {
      throw new AppError('VALIDATION_ERROR', '取消售后必须填写原因，请补上原因后再取消');
    }
    const result = await this.db
      .prepare(
        `UPDATE service_case SET status = ?, cancel_reason = CASE WHEN ? = 'cancelled' THEN ? ELSE cancel_reason END,
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        input.toStatus,
        input.toStatus,
        input.reason ?? null,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();
    if ((result.meta.changes ?? 0) === 0)
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    const audit = this.audit({
      ...input,
      action: 'service_case.change_status',
      entityId: input.id,
      reason: input.reason ?? null,
    });
    await this.db
      .prepare(audit.sql)
      .bind(...audit.params)
      .run();
    return this.get(input.id);
  }

  async resolve(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      resolution: string;
      resolvedAt?: string;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status === 'closed' || current.status === 'cancelled') {
      throw new AppError(
        'SERVICE_CLOSED_IMMUTABLE',
        '已经结案，不能再标记为已解决。如需继续处理，请创建关联复发',
      );
    }
    const allowed = ALLOWED[current.status] ?? [];
    if (!allowed.includes('resolved')) {
      throw new AppError(
        'SERVICE_STATUS_TRANSITION_INVALID',
        `当前是「${labelOf(SERVICE_STATUS_LABELS, current.status)}」，不能直接标记为已解决。请按售后流程一步步操作`,
      );
    }
    if (current.charge_type === 'undecided') {
      throw new AppError(
        'SERVICE_CHARGE_UNDECIDED',
        '请先填写费用类型（质保 / 收费 / 免费）再标记为已解决',
      );
    }
    if (current.charge_type === 'paid' && current.actual_fee_cents === null) {
      throw new AppError('VALIDATION_ERROR', '收费类售后必须填写实际费用，请补上后再标记为已解决');
    }
    const resolvedAt = input.resolvedAt ?? input.now;
    const result = await this.db
      .prepare(
        `UPDATE service_case SET status='resolved', resolution=?, resolved_at=?, updated_at=?, row_version=row_version+1
         WHERE id=? AND row_version=?`,
      )
      .bind(input.resolution.trim(), resolvedAt, input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0)
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    const audit = this.audit({ ...input, action: 'service_case.resolve', entityId: input.id });
    await this.db
      .prepare(audit.sql)
      .bind(...audit.params)
      .run();
    await this.completeRelatedTasks(input.id, input.now);
    return this.get(input.id);
  }

  async close(input: ServiceBase & { id: number; rowVersion: number; confirmedComplete: true }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'resolved') {
      throw new AppError(
        'SERVICE_STATUS_TRANSITION_INVALID',
        '只有已解决的售后才能结案。请先填写解决方案并标记已解决',
      );
    }
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `UPDATE service_case SET status='closed', closed_at=?, updated_at=?, row_version=row_version+1
           WHERE id=? AND row_version=?`,
        )
        .bind(input.now, input.now, input.id, input.rowVersion),
    ];

    // 仅完成的维修/预防维护/校准类售后回写设备服务历史，取结案业务日期；
    // 全部在同一条批次里完成，保证原子。
    const SERVICE_SUMMARY_TYPES = new Set<ServiceCaseType>(['repair', 'maintenance', 'calibration']);
    if (SERVICE_SUMMARY_TYPES.has(current.type as ServiceCaseType)) {
      const contexts = await this.repo().assetContexts([input.id]);
      const assetIds = [...new Set(contexts.map((context) => context.asset_id))];
      const serviceDate = beijingCalendarDate(input.now);
      const description = `售后 ${current.case_no} 结案：${current.subject}`;
      for (const assetId of assetIds) {
        statements.push(
          this.db
            .prepare(
              `UPDATE asset SET
                 last_service_date = CASE WHEN last_service_date IS NULL OR last_service_date < ? THEN ? ELSE last_service_date END,
                 updated_at = ?, row_version = row_version + 1
               WHERE id = ? AND archived_at IS NULL`,
            )
            .bind(serviceDate, serviceDate, input.now, assetId),
          this.db
            .prepare(
              `INSERT INTO asset_history (asset_id, event_type, event_date, description, created_by_account_id, created_at)
               VALUES (?, 'service_summary', ?, ?, ?, ?)`,
            )
            .bind(assetId, serviceDate, description, input.actor.id, input.now),
        );
      }
    }

    statements.push(
      this.db
        .prepare(
          `UPDATE task SET status = 'completed', completed_at = ?, updated_at = ?, row_version = row_version + 1
           WHERE service_case_id = ? AND status = 'pending' AND archived_at IS NULL`,
        )
        .bind(input.now, input.now, input.id),
    );

    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'service_case.close',
      entityType: 'service_case',
      entityId: input.id,
      reason: '用户确认处理结果、费用和客户确认已补齐',
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'service_case', id: input.id, expectedRowVersion: input.rowVersion + 1 }],
      requireCondition: {
        sql: '(SELECT closed_at FROM service_case WHERE id = ?) = ?',
        params: [input.id, input.now],
      },
    });
    statements.push(this.db.prepare(audit.sql).bind(...audit.params));
    await runGuardedBatch(this.db, statements);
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
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      subject: string;
      problemDescription: string;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'closed' && current.status !== 'cancelled') {
      throw new AppError(
        'SERVICE_FOLLOW_UP_REQUIRED',
        '只有已结案或已取消的售后才能创建关联复发。请先结案或取消当前单',
      );
    }
    const contexts = await this.repo().assetContexts([current.id]);
    return this.create({
      ...input,
      assetId: current.asset_id,
      assetIds: contexts.map((item) => item.asset_id),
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
    if ((result.meta.changes ?? 0) === 0)
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    const audit = this.audit({
      ...input,
      action: 'service_case.archive',
      entityId: input.id,
      reason: input.reason,
    });
    await this.db
      .prepare(audit.sql)
      .bind(...audit.params)
      .run();
    return this.get(input.id);
  }

  async restore(input: ServiceBase & { id: number; rowVersion: number; reason: string }) {
    const row = await this.repo().findById(input.id);
    if (!row || !row.archived_at)
      throw new AppError('NOT_FOUND', '找不到这条已归档售后。请确认它已归档后再恢复。');
    if (row.row_version !== input.rowVersion)
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    await this.db
      .prepare(
        `UPDATE service_case SET archived_at=NULL, archived_by_account_id=NULL, updated_at=?, row_version=row_version+1
         WHERE id=? AND row_version=?`,
      )
      .bind(input.now, input.id, input.rowVersion)
      .run();
    const audit = this.audit({
      ...input,
      action: 'service_case.restore',
      entityId: input.id,
      reason: input.reason,
    });
    await this.db
      .prepare(audit.sql)
      .bind(...audit.params)
      .run();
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
      rowVersion: number;
      actionAt: string;
      actionType: string;
      description: string;
      result?: string | null;
      nextAction?: string | null;
      createTask?: { title: string; dueAt: string; assigneeAccountId?: number } | null;
    },
  ) {
    const current = await this.loadMutable(input.serviceCaseId, input.rowVersion);
    this.assertEditable(current);
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `UPDATE service_case SET updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND archived_at IS NULL
             AND status NOT IN ('closed', 'cancelled')`,
        )
        .bind(input.now, input.serviceCaseId, input.rowVersion),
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
    if (input.createTask) {
      const asset = await this.db
        .prepare('SELECT installed_organization_unit_id FROM asset WHERE id = ?')
        .bind(current.asset_id)
        .first<{ installed_organization_unit_id: number }>();
      statements.push(
        this.db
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
          ),
      );
    }
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'service_action.create',
      entityType: 'service_case',
      entityId: input.serviceCaseId,
      after: { actionType: input.actionType },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [
        { table: 'service_case', id: input.serviceCaseId, expectedRowVersion: input.rowVersion + 1 },
      ],
      requireCondition: {
        sql: '(SELECT updated_at FROM service_case WHERE id = ?) = ?',
        params: [input.serviceCaseId, input.now],
      },
    });
    statements.push(this.db.prepare(audit.sql).bind(...audit.params));
    await runGuardedBatch(this.db, statements);
    return this.listActions(input.serviceCaseId);
  }

  async voidAction(
    input: ServiceBase & { actionId: number; rowVersion: number; reason: string },
  ) {
    const row = await this.db
      .prepare('SELECT * FROM service_action WHERE id = ?')
      .bind(input.actionId)
      .first<{ id: number; voided_at: string | null; service_case_id: number }>();
    if (!row) throw new AppError('NOT_FOUND', '找不到这条处理记录。请刷新后再试。');
    if (row.voided_at)
      throw new AppError(
        'SERVICE_ACTION_ALREADY_VOIDED',
        '这条处理记录已经作废，不用再作废。请刷新后再看。',
      );
    const current = await this.loadMutable(row.service_case_id, input.rowVersion);
    this.assertEditable(current);
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `UPDATE service_case SET updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND archived_at IS NULL
             AND status NOT IN ('closed', 'cancelled')`,
        )
        .bind(input.now, row.service_case_id, input.rowVersion),
      this.db
        .prepare(
          `UPDATE service_action SET voided_at=?, voided_by_account_id=?, void_reason=? WHERE id=? AND voided_at IS NULL`,
        )
        .bind(input.now, input.actor.id, input.reason.trim(), input.actionId),
    ];
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'service_action.void',
      entityType: 'service_case',
      entityId: row.service_case_id,
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [
        { table: 'service_case', id: row.service_case_id, expectedRowVersion: input.rowVersion + 1 },
      ],
      requireCondition: {
        sql: '(SELECT updated_at FROM service_case WHERE id = ?) = ?',
        params: [row.service_case_id, input.now],
      },
    });
    statements.push(this.db.prepare(audit.sql).bind(...audit.params));
    await runGuardedBatch(this.db, statements);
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
    if (!current || current.archived_at)
      throw new AppError('NOT_FOUND', '找不到这条售后。请返回列表刷新后再打开。');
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
    if (!current) throw new AppError('NOT_FOUND', '找不到这条售后。请返回列表刷新后再打开。');
    this.assertEditable(current);
    await this.db
      .prepare('DELETE FROM service_part WHERE id=? AND service_case_id=?')
      .bind(input.partId, input.serviceCaseId)
      .run();
    return this.listParts(input.serviceCaseId);
  }
}
