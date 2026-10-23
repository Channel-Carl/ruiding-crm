import { readBusinessParameters } from '../system/business-parameters.service';
import {
  maintenanceSchedule,
  type MaintenanceFields,
  type MaintenancePlanPublic,
} from '@ruiding/shared';
import {
  AssetMaintenanceRepository,
  type MaintenancePlanRow,
} from '../../db/repositories/asset-maintenance.repository';
import { AssetRepository } from '../../db/repositories/asset.repository';
import {
  auditStatement,
  guardedAuditStatement,
  auditObjectSql,
} from '../../db/transaction/audit-and-settings';
import { runGuardedBatch } from '../../db/transaction/guarded-batch';
import { AppError } from '../../lib/errors';
import { shanghaiToday } from '../../lib/payment-status';
import type { ServiceBase } from './asset.service';
import type { AccountRow } from '../../db/repositories/account.repository';

export function publicMaintenancePlan(
  row: MaintenancePlanRow,
  today: string,
  reminderDays = 30,
): MaintenancePlanPublic {
  const fields: MaintenanceFields = {
    title: row.title,
    kind: row.kind,
    intervalMonths: row.interval_months,
    enabled: row.enabled === 1,
    followupStatus: row.followup_status,
    followupNote: row.followup_note,
    deferredUntil: row.deferred_until,
    opportunityId: row.opportunity_id,
    serviceCaseId: row.service_case_id,
  };
  return {
    ...fields,
    id: row.id,
    sourceProductId: row.source_product_id,
    sourceConfigVersion: row.source_config_version,
    assetId: row.asset_id,
    completedCycles: row.completed_cycles,
    lastCompletedDate: row.last_completed_date,
    rowVersion: row.row_version,
    warrantyStartDate: row.warranty_start_date,
    ...maintenanceSchedule(
      {
        ...fields,
        enabled: fields.enabled && row.lifecycle_status !== 'retired',
        warrantyStartDate: row.warranty_start_date,
        completedCycles: row.completed_cycles,
      },
      today,
      reminderDays,
    ),
    brand: row.brand,
    model: row.model,
    serialNo: row.serial_no,
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    contactId: row.contact_id,
    contactName: row.contact_name,
    ownerAccountId: row.owner_account_id,
    ownerName: row.owner_name,
    opportunityTitle: row.opportunity_title,
    serviceCaseNo: row.service_case_no,
  };
}

export function maintenanceDedupKey(plan: MaintenancePlanPublic) {
  return `maintenance_due:plan:${plan.id}:start:${plan.warrantyStartDate}:months:${plan.intervalMonths}:cycle:${plan.completedCycles}:due:${plan.nextDueDate}`;
}

export class AssetMaintenanceService {
  private readonly repo: AssetMaintenanceRepository;
  private viewModules?: Promise<Set<string>>;
  constructor(private readonly db: D1Database) {
    this.repo = new AssetMaintenanceRepository(db);
  }

  private async visible(plan: MaintenancePlanPublic, actor: AccountRow) {
    if (actor.is_admin) return plan;
    this.viewModules ??= this.db
      .prepare('SELECT module FROM account_permission WHERE account_id=? AND can_view=1')
      .bind(actor.id)
      .all<{ module: string }>()
      .then((result) => new Set(result.results.map((p) => p.module)));
    const modules = await this.viewModules;
    if (!modules.has('opportunity') && !modules.has('research')) plan.opportunityTitle = null;
    if (!modules.has('service')) plan.serviceCaseNo = null;
    if (!modules.has('customer_map')) {
      plan.contactName = null;
      plan.contactId = null;
    }
    return plan;
  }

  private async public(row: MaintenancePlanRow, actor: AccountRow, now: string) {
    const { values } = await readBusinessParameters(this.db);
    return this.visible(
      publicMaintenancePlan(
        row,
        shanghaiToday(now),
        values[
          row.kind === 'calibration'
            ? 'notification.calibration_days'
            : 'notification.consumable_days'
        ] as number,
      ),
      actor,
    );
  }

  async list(input: {
    page: number;
    pageSize: number;
    assetId?: number;
    dueOnly?: string;
    now: string;
    actor: AccountRow;
  }) {
    if (input.assetId) await this.asset(input.assetId);
    const today = shanghaiToday(input.now);
    const { values } = await readBusinessParameters(this.db);
    const items: MaintenancePlanPublic[] = [];
    let after = 0;
    let total = 0;
    // ponytail: bounded scans keep one calendar implementation; add indexed projections if measured scale requires them.
    while (true) {
      const rows = await this.repo.scan(after, 200, input.assetId);
      if (!rows.length) break;
      for (const row of rows) {
        after = row.id;
        const plan = publicMaintenancePlan(
          row,
          today,
          values[
            row.kind === 'calibration'
              ? 'notification.calibration_days'
              : 'notification.consumable_days'
          ] as number,
        );
        if (input.dueOnly === 'true' && !['due', 'overdue'].includes(plan.scheduleStatus)) continue;
        if (total >= (input.page - 1) * input.pageSize && items.length < input.pageSize)
          items.push(plan);
        total++;
      }
    }
    return {
      items: await Promise.all(items.map((plan) => this.visible(plan, input.actor))),
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  }

  private async asset(id: number) {
    const asset = await new AssetRepository(this.db).findById(id);
    if (!asset || asset.archived_at) throw new AppError('NOT_FOUND', '设备不存在或已归档');
    return asset;
  }

  private async mutable(id: number, assetId: number, version: number) {
    const row = await this.repo.find(id);
    if (!row || row.archived_at || row.asset_archived_at || row.asset_id !== assetId)
      throw new AppError('NOT_FOUND', '维护计划不存在或已归档');
    if (row.row_version !== version)
      throw new AppError('STALE_WRITE', '维护计划已更新，请刷新后重试');
    return row;
  }

  private async validateLinks(
    input: ServiceBase,
    assetId: number,
    fields: MaintenanceFields,
    before?: MaintenancePlanRow,
  ) {
    for (const [module, id, previous] of [
      ['opportunity', fields.opportunityId, before?.opportunity_id],
      ['service', fields.serviceCaseId, before?.service_case_id],
    ] as const) {
      if (!id || id === previous) continue;
      if (!input.actor.is_admin) {
        const access = await this.db
          .prepare(
            `SELECT 1 AS allowed FROM account_permission
          WHERE account_id=? AND can_view=1 AND module IN (?, ?)`,
          )
          .bind(input.actor.id, module, module === 'opportunity' ? 'research' : module)
          .first();
        if (!access) throw new AppError('FORBIDDEN', '无权关联该业务模块');
      }
      const reference =
        module === 'opportunity'
          ? await this.db
              .prepare('SELECT id FROM opportunity WHERE id=? AND archived_at IS NULL')
              .bind(id)
              .first()
          : await this.db
              .prepare(
                `SELECT sc.id FROM service_case sc JOIN service_case_asset sa ON sa.service_case_id=sc.id
            WHERE sc.id=? AND sa.asset_id=? AND sc.archived_at IS NULL`,
              )
              .bind(id, assetId)
              .first();
      if (!reference)
        throw new AppError(
          'VALIDATION_ERROR',
          module === 'service' ? '请选择包含当前设备的有效售后事件' : '商机不存在或已归档',
        );
    }
  }

  private source(input: ServiceBase) {
    return {
      accountId: input.actor.id,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    };
  }

  private notificationResolution(input: ServiceBase, planId: number) {
    const where = "type='maintenance_due' AND dedup_key LIKE ? AND resolved_at IS NULL";
    const params = [`maintenance_due:plan:${planId}:%`];
    const audit = auditStatement({
      ...this.source(input),
      action: 'notification.resolve',
      entityType: 'notification',
      entityId: { sql: 'notification.id', params: [] },
      before: auditObjectSql({ resolvedAt: { sql: 'notification.resolved_at' } }),
      after: { resolvedAt: input.now },
      rowSource: { sql: `FROM notification WHERE ${where}`, params },
    });
    return [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(`UPDATE notification SET resolved_at=? WHERE ${where}`)
        .bind(input.now, ...params),
    ];
  }

  async create(input: ServiceBase & { assetId: number; fields: MaintenanceFields }) {
    const asset = await this.asset(input.assetId);
    await this.validateLinks(input, input.assetId, input.fields);
    const audit = guardedAuditStatement({
      ...this.source(input),
      action: 'asset.maintenance_create',
      entityType: 'asset',
      entityId: asset.id,
      after: auditObjectSql({
        planId: { sql: 'last_insert_rowid()' },
        ...Object.fromEntries(
          Object.entries(input.fields).map(([key, value]) => [
            key,
            { sql: '?', params: [value === true ? 1 : value === false ? 0 : value] },
          ]),
        ),
      }),
      guards: [{ table: 'asset', id: asset.id, expectedRowVersion: asset.row_version }],
      requireCondition: {
        sql: 'EXISTS(SELECT 1 FROM asset WHERE id=? AND archived_at IS NULL)',
        params: [asset.id],
      },
    });
    const results = await runGuardedBatch(this.db, [
      this.repo.insert(asset.id, input.fields, input.now),
      this.db.prepare(audit.sql).bind(...audit.params),
    ]);
    return this.public(
      (await this.repo.find(results[0]!.meta.last_row_id))!,
      input.actor,
      input.now,
    );
  }

  private async write(
    input: ServiceBase,
    before: MaintenancePlanRow,
    action: string,
    after: object,
    statement: D1PreparedStatement,
  ) {
    const audit = guardedAuditStatement({
      ...this.source(input),
      action,
      entityType: 'asset',
      entityId: before.asset_id,
      before: publicMaintenancePlan(before, shanghaiToday(input.now)),
      after: { planId: before.id, ...after },
      guards: [
        { table: 'asset', id: before.asset_id, expectedRowVersion: before.asset_row_version },
      ],
      requireCondition: {
        sql: `EXISTS(SELECT 1 FROM asset_maintenance_plan p JOIN asset a ON a.id=p.asset_id
        WHERE p.id=? AND p.row_version=? AND p.archived_at IS NULL AND a.archived_at IS NULL)`,
        params: [before.id, before.row_version],
      },
    });
    await runGuardedBatch(this.db, [
      this.db.prepare(audit.sql).bind(...audit.params),
      statement,
      ...this.notificationResolution(input, before.id),
    ]);
  }

  async update(
    input: ServiceBase & {
      assetId: number;
      id: number;
      rowVersion: number;
      fields: MaintenanceFields;
    },
  ) {
    const before = await this.mutable(input.id, input.assetId, input.rowVersion);
    await this.validateLinks(input, input.assetId, input.fields, before);
    await this.write(
      input,
      before,
      'asset.maintenance_update',
      input.fields,
      this.repo.update(input.id, input.rowVersion, input.fields, input.now),
    );
    return this.public((await this.repo.find(input.id))!, input.actor, input.now);
  }

  async complete(
    input: ServiceBase & {
      assetId: number;
      id: number;
      rowVersion: number;
      completedDate: string;
      note?: string;
    },
  ) {
    const before = await this.mutable(input.id, input.assetId, input.rowVersion);
    const today = shanghaiToday(input.now);
    if (!before.warranty_start_date || !before.interval_months)
      throw new AppError('VALIDATION_ERROR', '请先配置质保起始日期和维护周期，再记录完成');
    if (
      input.completedDate < before.warranty_start_date ||
      input.completedDate > today ||
      (before.last_completed_date && input.completedDate < before.last_completed_date)
    )
      throw new AppError(
        'VALIDATION_ERROR',
        '完成日期应在质保起始日和今天之间，且不能早于上次完成日期',
      );
    if (
      before.completed_cycles >= 1000 ||
      Number(before.warranty_start_date.slice(0, 4)) +
        (before.interval_months * (before.completed_cycles + 2)) / 12 >=
        9999
    )
      throw new AppError('VALIDATION_ERROR', '维护轮次超出日期范围');
    await this.write(
      input,
      before,
      'asset.maintenance_complete',
      {
        completedDate: input.completedDate,
        completedCycles: before.completed_cycles + 1,
        note: input.note,
      },
      this.repo.complete(input.id, input.rowVersion, input.completedDate, null, input.now),
    );
    return this.public((await this.repo.find(input.id))!, input.actor, input.now);
  }

  async archive(input: ServiceBase & { assetId: number; id: number; rowVersion: number }) {
    const before = await this.mutable(input.id, input.assetId, input.rowVersion);
    await this.write(
      input,
      before,
      'asset.maintenance_archive',
      { archivedAt: input.now },
      this.repo.archive(input.id, input.rowVersion, input.now),
    );
    return { id: input.id };
  }
}
