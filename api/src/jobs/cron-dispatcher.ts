import {
  auditObjectSql,
  auditStatement,
  type AuditSource,
} from '../db/transaction/audit-and-settings';
import type { JobName, JobRunStatus } from '@ruiding/shared';
import { JOB_NAMES, type BusinessParameterSnapshot, type NotificationType } from '@ruiding/shared';
import { readBusinessParameters } from '../modules/system/business-parameters.service';
import type { CreateNotificationInput } from '../db/repositories/notification.repository';
import { JobRunRepository } from '../db/repositories/job-run.repository';
import { NotificationRepository } from '../db/repositories/notification.repository';
import { NotificationService } from '../modules/notification/notification.service';
import { addUtcDays } from '../lib/constants';
import { isMissingNextAction } from '../lib/opportunity-math';
import { shanghaiToday } from '../lib/payment-status';
import { AssetMaintenanceRepository } from '../db/repositories/asset-maintenance.repository';
import { ProductMaintenanceService } from '../modules/catalog/product-maintenance.service';
import {
  publicMaintenancePlan,
  maintenanceDedupKey,
} from '../modules/asset/asset-maintenance.service';
import {
  CONTRACT_RECEIVABLE_TARGET_SQL,
  EFFECTIVE_CONTRACT_RECEIVED_SQL,
} from '../lib/payment-sql';

const BATCH_SIZE = 200;
const ERROR_SUMMARY_MAX = 2000;

const LATEST_CONTRACT_SHIPMENT_SQL = `(SELECT MAX(d.shipped_date)
  FROM delivery_order d
  WHERE d.contract_id = c.id AND d.archived_at IS NULL
    AND d.shipped_date IS NOT NULL AND d.status IN ('shipped', 'delivered'))`;

const ACTIVE_INSTALLMENT_ID_SQL = `(SELECT MIN(active_installment.id)
  FROM payment_installment active_installment
  WHERE active_installment.contract_id = c.id AND active_installment.cancelled_at IS NULL)`;

type JobStats = {
  processedCount: number;
  createdCount: number;
  resolvedCount: number;
  failedCount: number;
  errors: string[];
};

type CronContext = {
  db: D1Database;
  auditSource: AuditSource;
  nowIso: string;
  today: string;
  parameters: BusinessParameterSnapshot;
  permissions: Map<number, { admin: boolean; modules: Set<string> }>;
  warrantyDays: number;
  taskDueDays: number;
  notifications: NotificationService;
  notificationRepo: NotificationRepository;
};

function emptyStats(): JobStats {
  return { processedCount: 0, createdCount: 0, resolvedCount: 0, failedCount: 0, errors: [] };
}

function recordError(stats: JobStats, label: string, error: unknown): void {
  stats.failedCount += 1;
  const message = error instanceof Error ? error.message : String(error);
  stats.errors.push(`${label}: ${message.slice(0, 120)}`);
}

function finalizeStatus(stats: JobStats): JobRunStatus {
  if (stats.failedCount > 0) {
    return 'partial';
  }
  return 'success';
}

function errorSummary(stats: JobStats): string | null {
  if (stats.errors.length === 0) {
    return null;
  }
  return stats.errors.join('; ').slice(0, ERROR_SUMMARY_MAX);
}

function addCalendarDays(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function shanghaiTomorrowBounds(nowIso: string): { start: string; end: string } {
  const OFFSET = 8 * 60 * 60 * 1000;
  const localDay = Math.floor((Date.parse(nowIso) + OFFSET) / 86_400_000);
  const startMs = (localDay + 1) * 86_400_000 - OFFSET;
  const endMs = startMs + 86_400_000;
  return { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() };
}

async function loadActiveAccountIds(db: D1Database): Promise<Set<number>> {
  const rows = await db.prepare('SELECT id FROM account WHERE is_active = 1').all<{ id: number }>();
  return new Set(rows.results.map((row) => row.id));
}

const reminderRules: Partial<Record<NotificationType, { enabled: string; modules: string[] }>> = {
  warranty_expiry: { enabled: 'warranty_expiring', modules: ['asset'] },
  task_due: { enabled: 'task_due', modules: ['work'] },
  payment_overdue: { enabled: 'shipped_unpaid', modules: ['payment'] },
  service_schedule: { enabled: 'service_scheduled', modules: ['service'] },
  opportunity_no_next_action: {
    enabled: 'missing_next_action',
    modules: ['opportunity', 'research'],
  },
  maintenance_due: { enabled: 'consumable_due', modules: ['asset'] },
};
function eventKey(key: string) {
  return key.replace(/:repeat:\d+$/, '');
}
function maintenanceDays(ctx: CronContext, kind: string) {
  return ctx.parameters.values[
    kind === 'calibration' ? 'notification.calibration_days' : 'notification.consumable_days'
  ] as number;
}
function permittedRecipient(ctx: CronContext, id: number, type: NotificationType) {
  const p = ctx.permissions.get(id);
  const rule = reminderRules[type];
  return !!p && (p.admin || !!rule?.modules.some((m) => p.modules.has(m)));
}
function matchesRecipientMode(ctx: CronContext, id: number, owner: number | null, key: string) {
  const mode = ctx.parameters.values[`notification.recipient.${key}`];
  const access = ctx.permissions.get(id);
  return (
    mode === 'permitted' ||
    (mode === 'admin'
      ? !!access?.admin
      : mode === 'responsible'
        ? owner === id
        : !!access?.admin || owner === id)
  );
}
async function createConfiguredNotification(
  ctx: CronContext,
  input: Omit<CreateNotificationInput, 'createdAt' | 'recipientAccountId'> & {
    now: string;
    recipientAccountId: number | null;
  },
  overrideKey?: string,
) {
  const rule =
    input.type === 'payment_overdue' && input.dedupKey.startsWith('payment_due:')
      ? { enabled: 'payment_due', modules: ['payment'] }
      : reminderRules[input.type];
  if (
    input.type !== 'maintenance_due' &&
    rule &&
    ctx.parameters.values[`notification.enabled.${rule.enabled}`] === false
  )
    return false;

  const mode = ctx.parameters.values[`notification.recipient.${overrideKey ?? rule?.enabled}`];
  const recipients = new Set<number>();
  if (
    mode !== 'admin' &&
    input.recipientAccountId !== null &&
    permittedRecipient(ctx, input.recipientAccountId, input.type)
  )
    recipients.add(input.recipientAccountId);
  if (mode !== 'responsible')
    for (const [id, p] of ctx.permissions)
      if (p.admin || (mode === 'permitted' && permittedRecipient(ctx, id, input.type)))
        recipients.add(id);
  const repeat = ctx.parameters.values['notification.repeat_days'];
  let created = false;
  for (const id of recipients) {
    let key = input.dedupKey;
    if (typeof repeat === 'number') {
      const prefix = `${input.dedupKey}:repeat:`;
      const latest = await ctx.db
        .prepare(
          `SELECT dedup_key,created_at FROM notification WHERE recipient_account_id=? AND (dedup_key=? OR substr(dedup_key,1,?)=?) ORDER BY created_at DESC,id DESC LIMIT 1`,
        )
        .bind(id, input.dedupKey, prefix.length, prefix)
        .first<{ dedup_key: string; created_at: string }>();
      key =
        latest && Date.parse(ctx.nowIso) - Date.parse(latest.created_at) >= repeat * 86400000
          ? `${prefix}${Math.floor(Date.parse(ctx.nowIso) / 86400000)}`
          : (latest?.dedup_key ?? input.dedupKey);
    }
    const inserted = await ctx.notifications.createIfAbsent({
      ...input,
      recipientAccountId: id,
      dedupKey: key,
    });
    if (!inserted) {
      if (input.type === 'maintenance_due') await ctx.notificationRepo.reopenMaintenance(id, key);
      else await ctx.notificationRepo.reopenAfterRecalculation(id, key);
    }
    created = inserted || created;
  }
  return created;
}
async function reconcileConfiguredNotifications(ctx: CronContext, job: string, stats: JobStats) {
  const rule = reminderRules[job as NotificationType];
  if (!rule) return;
  let afterId = 0;
  while (true) {
    const rows = await ctx.notificationRepo.listUnresolvedByType({
      type: job as NotificationType,
      afterId,
      limit: BATCH_SIZE,
    });
    for (const row of rows) {
      afterId = row.id;
      const ownerSql: Record<string, string> = {
        warranty_expiry: 'SELECT service_owner_account_id AS owner FROM asset WHERE id=?',
        task_due: 'SELECT assignee_account_id AS owner FROM task WHERE id=?',
        opportunity_no_next_action: 'SELECT owner_account_id AS owner FROM opportunity WHERE id=?',
        service_schedule: 'SELECT owner_account_id AS owner FROM service_case WHERE id=?',
        payment_overdue:
          'SELECT c.owner_account_id AS owner FROM payment_installment i JOIN contract c ON c.id=i.contract_id WHERE i.id=?',
      };
      const owner = await ctx.db
        .prepare(ownerSql[job]!)
        .bind(row.entity_id)
        .first<{ owner: number | null }>();
      const enabledKey =
        job === 'payment_overdue' && row.dedup_key.startsWith('payment_due:')
          ? 'payment_due'
          : rule.enabled;
      const disabled =
        job !== 'maintenance_due' &&
        ctx.parameters.values[`notification.enabled.${enabledKey}`] === false;
      const eligible = matchesRecipientMode(
        ctx,
        row.recipient_account_id,
        owner?.owner ?? null,
        enabledKey,
      );
      const excluded =
        disabled ||
        !eligible ||
        !permittedRecipient(ctx, row.recipient_account_id, job as NotificationType);
      if (excluded && (await ctx.notificationRepo.resolveAfterRecalculation(row.id, ctx.nowIso)))
        stats.resolvedCount++;
    }
    if (rows.length < BATCH_SIZE) break;
  }
}

async function buildContext(
  db: D1Database,
  nowIso: string,
  auditSource: AuditSource,
  parameters: BusinessParameterSnapshot,
): Promise<CronContext> {
  const rows = await db
    .prepare(
      `SELECT a.id,a.is_admin,p.module FROM account a LEFT JOIN account_permission p ON p.account_id=a.id AND p.can_view=1 WHERE a.is_active=1`,
    )
    .all<{ id: number; is_admin: number; module: string | null }>();
  const permissions = new Map<number, { admin: boolean; modules: Set<string> }>();
  for (const row of rows.results) {
    const access = permissions.get(row.id) ?? {
      admin: row.is_admin === 1,
      modules: new Set<string>(),
    };
    if (row.module) access.modules.add(row.module);
    permissions.set(row.id, access);
  }
  return {
    db,
    auditSource,
    nowIso,
    today: shanghaiToday(nowIso),
    parameters,
    permissions,
    warrantyDays: parameters.values['notification.warranty_days'] as number,
    taskDueDays: parameters.values['notification.task_due_days'] as number,
    notifications: new NotificationService(db, auditSource),
    notificationRepo: new NotificationRepository(db, auditSource),
  };
}

async function runWarrantyExpiryJob(ctx: CronContext): Promise<JobStats> {
  const stats = emptyStats();
  const horizon = addCalendarDays(ctx.today, ctx.warrantyDays);
  let afterId = 0;

  while (true) {
    const rows = await ctx.db
      .prepare(
        `SELECT a.id, a.brand, a.model, a.warranty_until, a.service_owner_account_id,
                ou.name AS organization_name
         FROM asset a
         LEFT JOIN organization_unit ou ON ou.id = COALESCE(a.installed_organization_unit_id, a.owner_organization_unit_id)
         WHERE a.archived_at IS NULL
           AND a.lifecycle_status != 'retired'
           AND a.warranty_until IS NOT NULL
           AND a.warranty_until >= ?
           AND a.warranty_until <= ?
           AND a.service_owner_account_id IS NOT NULL
           AND a.id > ?
         ORDER BY a.id ASC
         LIMIT ?`,
      )
      .bind(ctx.today, horizon, afterId, BATCH_SIZE)
      .all<{
        id: number;
        brand: string;
        model: string;
        warranty_until: string;
        service_owner_account_id: number;
        organization_name: string | null;
      }>();

    if (rows.results.length === 0) {
      break;
    }

    for (const asset of rows.results) {
      stats.processedCount += 1;
      afterId = asset.id;
      try {
        const dedupKey = `warranty_expiry:asset:${asset.id}:until:${asset.warranty_until}`;
        const orgPrefix = asset.organization_name ? `【${asset.organization_name}】` : '';
        const created = await createConfiguredNotification(ctx, {
          recipientAccountId: asset.service_owner_account_id,
          type: 'warranty_expiry',
          title: '设备保修即将到期',
          message: `${orgPrefix}${asset.brand} ${asset.model} 保修将于 ${asset.warranty_until} 到期`,
          entityType: 'asset',
          entityId: asset.id,
          dedupKey,
          remindAt: ctx.nowIso,
          now: ctx.nowIso,
        });
        if (created) {
          stats.createdCount += 1;
        }
      } catch (error) {
        recordError(stats, `asset:${asset.id}`, error);
      }
    }

    if (rows.results.length < BATCH_SIZE) {
      break;
    }
  }

  let resolveAfterId = 0;
  while (true) {
    const pending = await ctx.notificationRepo.listUnresolvedByType({
      type: 'warranty_expiry',
      afterId: resolveAfterId,
      limit: BATCH_SIZE,
    });
    if (pending.length === 0) {
      break;
    }
    for (const row of pending) {
      resolveAfterId = row.id;
      stats.processedCount += 1;
      try {
        const asset = await ctx.db
          .prepare(
            `SELECT id, archived_at, lifecycle_status, warranty_until, service_owner_account_id
             FROM asset WHERE id = ?`,
          )
          .bind(row.entity_id)
          .first<{
            id: number;
            archived_at: string | null;
            lifecycle_status: string;
            warranty_until: string | null;
            service_owner_account_id: number | null;
          }>();
        const expectedKey =
          asset && asset.warranty_until
            ? `warranty_expiry:asset:${asset.id}:until:${asset.warranty_until}`
            : null;
        const stillValid =
          asset &&
          asset.archived_at === null &&
          asset.lifecycle_status !== 'retired' &&
          asset.warranty_until !== null &&
          asset.warranty_until >= ctx.today &&
          asset.warranty_until <= horizon &&
          asset.service_owner_account_id !== null &&
          eventKey(row.dedup_key) === expectedKey;
        if (!stillValid) {
          const resolved = await ctx.notificationRepo.resolveAfterRecalculation(row.id, ctx.nowIso);
          if (resolved) {
            stats.resolvedCount += 1;
          }
        }
      } catch (error) {
        recordError(stats, `warranty_resolve:${row.id}`, error);
      }
    }
    if (pending.length < BATCH_SIZE) {
      break;
    }
  }

  return stats;
}

async function runPaymentOverdueJob(ctx: CronContext): Promise<JobStats> {
  const stats = emptyStats();
  const activeAccountIds = await loadActiveAccountIds(ctx.db);
  const shipmentCutoff = addCalendarDays(
    ctx.today,
    -(ctx.parameters.values['payment.shipped_unpaid_days'] as number),
  );
  let afterId = 0;

  while (true) {
    const rows = await ctx.db
      .prepare(
        `SELECT c.id AS contract_id, c.contract_no, c.title,
                c.owner_account_id,
                COALESCE(
                  (SELECT name_snapshot FROM contract_party WHERE contract_id = c.id AND role = 'buyer' LIMIT 1),
                  (SELECT name_snapshot FROM contract_party WHERE contract_id = c.id AND role = 'end_user' LIMIT 1)
                ) AS customer_name,
                ${LATEST_CONTRACT_SHIPMENT_SQL} AS latest_shipped_at,
                ${ACTIVE_INSTALLMENT_ID_SQL} AS installment_id,
                ${EFFECTIVE_CONTRACT_RECEIVED_SQL} AS received
         FROM contract c
         WHERE c.archived_at IS NULL
           AND c.status IN ('signed', 'performing', 'completed')
           AND ${CONTRACT_RECEIVABLE_TARGET_SQL} > 0
           AND c.id > ?
           AND ${LATEST_CONTRACT_SHIPMENT_SQL} <= ?
           AND ${ACTIVE_INSTALLMENT_ID_SQL} IS NOT NULL
           AND ${EFFECTIVE_CONTRACT_RECEIVED_SQL} < ${CONTRACT_RECEIVABLE_TARGET_SQL}
         ORDER BY c.id ASC
         LIMIT ?`,
      )
      .bind(afterId, shipmentCutoff, BATCH_SIZE)
      .all<{
        contract_id: number;
        contract_no: string;
        title: string | null;
        owner_account_id: number;
        customer_name: string | null;
        latest_shipped_at: string;
        installment_id: number;
        received: number;
      }>();

    if (rows.results.length === 0) {
      break;
    }

    for (const row of rows.results) {
      stats.processedCount += 1;
      afterId = row.contract_id;
      try {
        const recipients = new Set<number>();
        if (activeAccountIds.has(row.owner_account_id)) {
          recipients.add(row.owner_account_id);
        }
        const dedupKey = `payment_overdue:contract:${row.contract_id}:shipment:${row.latest_shipped_at}`;
        const orgPrefix = row.customer_name ? `【${row.customer_name}】` : '';
        for (const recipientId of recipients) {
          const created = await createConfiguredNotification(ctx, {
            recipientAccountId: recipientId,
            type: 'payment_overdue',
            title: '回款逾期提醒',
            message: `${orgPrefix}合同 ${row.contract_no} 最近一次发货于 ${row.latest_shipped_at}，满 ${ctx.parameters.values['payment.shipped_unpaid_days']} 天仍未全额回款`,
            entityType: 'payment_installment',
            entityId: row.installment_id,
            dedupKey,
            remindAt: ctx.nowIso,
            now: ctx.nowIso,
          });
          if (created) {
            stats.createdCount += 1;
          }
        }
      } catch (error) {
        recordError(stats, `contract:${row.contract_id}`, error);
      }
    }

    if (rows.results.length < BATCH_SIZE) {
      break;
    }
  }

  let resolveAfterId = 0;
  while (true) {
    const pending = await ctx.notificationRepo.listUnresolvedByType({
      type: 'payment_overdue',
      afterId: resolveAfterId,
      limit: BATCH_SIZE,
    });
    if (pending.length === 0) {
      break;
    }
    for (const row of pending) {
      resolveAfterId = row.id;
      stats.processedCount += 1;
      try {
        if (eventKey(row.dedup_key).startsWith('payment_due:')) continue;
        const contract = await ctx.db
          .prepare(
            `SELECT c.id, c.status, c.amount_cents, c.archived_at,
                    ${LATEST_CONTRACT_SHIPMENT_SQL} AS latest_shipped_at,
                    ${ACTIVE_INSTALLMENT_ID_SQL} AS installment_id,
                    ${EFFECTIVE_CONTRACT_RECEIVED_SQL} AS received
             FROM payment_installment notification_installment
             JOIN contract c ON c.id = notification_installment.contract_id
             WHERE notification_installment.id = ?`,
          )
          .bind(row.entity_id)
          .first<{
            id: number;
            status: string;
            amount_cents: number;
            archived_at: string | null;
            latest_shipped_at: string | null;
            installment_id: number | null;
            received: number;
          }>();
        const expectedKey = contract?.latest_shipped_at
          ? `payment_overdue:contract:${contract.id}:shipment:${contract.latest_shipped_at}`
          : null;
        const stillOverdue =
          row.entity_type === 'payment_installment' &&
          contract !== null &&
          contract.archived_at === null &&
          ['signed', 'performing', 'completed'].includes(contract.status) &&
          contract.amount_cents > 0 &&
          contract.latest_shipped_at !== null &&
          contract.latest_shipped_at <= shipmentCutoff &&
          contract.installment_id !== null &&
          contract.received < contract.amount_cents &&
          eventKey(row.dedup_key) === expectedKey;
        if (!stillOverdue) {
          const resolved = await ctx.notificationRepo.resolveAfterRecalculation(row.id, ctx.nowIso);
          if (resolved) {
            stats.resolvedCount += 1;
          }
        }
      } catch (error) {
        recordError(stats, `payment_resolve:${row.id}`, error);
      }
    }
    if (pending.length < BATCH_SIZE) {
      break;
    }
  }

  return stats;
}

async function reconcilePaymentDue(ctx: CronContext, stats: JobStats) {
  const horizon = addCalendarDays(ctx.today, ctx.parameters.values['payment.due_days'] as number);
  const rows = await ctx.db
    .prepare(
      `SELECT i.id,i.due_date,c.contract_no,c.owner_account_id
  FROM payment_installment i JOIN contract c ON c.id=i.contract_id
  WHERE i.cancelled_at IS NULL AND c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
  AND i.due_date<=? AND i.amount_cents>COALESCE((SELECT SUM(r.amount_cents) FROM payment_receipt r WHERE r.payment_installment_id=i.id AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL AND NOT EXISTS(SELECT 1 FROM payment_receipt rev WHERE rev.reversal_of_receipt_id=r.id AND rev.voided_at IS NULL)),0)`,
    )
    .bind(horizon)
    .all<{ id: number; due_date: string; contract_no: string; owner_account_id: number }>();
  const keys = new Set(
    rows.results.map((r) => `payment_due:installment:${r.id}:date:${r.due_date}`),
  );
  for (const row of rows.results) {
    stats.processedCount++;
    if (
      await createConfiguredNotification(ctx, {
        recipientAccountId: row.owner_account_id,
        type: 'payment_overdue',
        title: row.due_date < ctx.today ? '回款计划逾期' : '回款计划临近到期',
        message: `合同 ${row.contract_no} 回款计划日期 ${row.due_date}，尚未收足`,
        entityType: 'payment_installment',
        entityId: row.id,
        dedupKey: `payment_due:installment:${row.id}:date:${row.due_date}`,
        remindAt: ctx.nowIso,
        now: ctx.nowIso,
      })
    )
      stats.createdCount++;
  }
  let afterId = 0;
  while (true) {
    const pending = await ctx.notificationRepo.listUnresolvedByType({
      type: 'payment_overdue',
      afterId,
      limit: BATCH_SIZE,
    });
    for (const row of pending) {
      afterId = row.id;
      if (
        row.dedup_key.startsWith('payment_due:') &&
        !keys.has(eventKey(row.dedup_key)) &&
        (await ctx.notificationRepo.resolveAfterRecalculation(row.id, ctx.nowIso))
      )
        stats.resolvedCount++;
    }
    if (pending.length < BATCH_SIZE) break;
  }
}

function taskEscalated(ctx: CronContext, dueAt: string) {
  const days = ctx.parameters.values['notification.escalation_days'];
  const date = shanghaiToday(dueAt);
  return typeof days === 'number' && date < ctx.today && date <= addCalendarDays(ctx.today, -days);
}
function taskReminderKey(ctx: CronContext, id: number, dueAt: string) {
  return `task_due:task:${id}:due:${dueAt}${taskEscalated(ctx, dueAt) ? ':escalated' : ''}`;
}

async function runTaskDueJob(ctx: CronContext): Promise<JobStats> {
  const stats = emptyStats();
  const dueThrough = addCalendarDays(ctx.today, ctx.taskDueDays);
  let afterId = 0;

  while (true) {
    const rows = await ctx.db
      .prepare(
        `SELECT t.id, t.title, t.due_at, t.assignee_account_id,
                COALESCE(ou.name, opp_ou.name) AS organization_name
         FROM task t
         LEFT JOIN organization_unit ou ON ou.id = t.organization_unit_id
         LEFT JOIN opportunity opp ON opp.id = t.opportunity_id
         LEFT JOIN organization_unit opp_ou ON opp_ou.id = opp.organization_unit_id
         WHERE t.archived_at IS NULL
           AND t.status = 'pending'
           AND t.id > ?
         ORDER BY t.id ASC
         LIMIT ?`,
      )
      .bind(afterId, BATCH_SIZE)
      .all<{
        id: number;
        title: string;
        due_at: string;
        assignee_account_id: number;
        organization_name: string | null;
      }>();

    if (rows.results.length === 0) {
      break;
    }

    for (const task of rows.results) {
      stats.processedCount += 1;
      afterId = task.id;
      try {
        const dueDate = shanghaiToday(task.due_at);
        if (dueDate > dueThrough) {
          continue;
        }
        const dedupKey = taskReminderKey(ctx, task.id, task.due_at);
        const orgPrefix = task.organization_name ? `【${task.organization_name}】` : '';
        const created = await createConfiguredNotification(ctx, {
          recipientAccountId: task.assignee_account_id,
          type: 'task_due',
          title: taskEscalated(ctx, task.due_at) ? '待办逾期升级提醒' : '待办到期提醒',
          message: `${orgPrefix}待办「${task.title}」已到期或即将到期`,
          entityType: 'task',
          entityId: task.id,
          dedupKey,
          remindAt: ctx.nowIso,
          now: ctx.nowIso,
        });
        if (created) {
          stats.createdCount += 1;
        }
      } catch (error) {
        recordError(stats, `task:${task.id}`, error);
      }
    }

    if (rows.results.length < BATCH_SIZE) {
      break;
    }
  }

  let resolveAfterId = 0;
  while (true) {
    const pending = await ctx.notificationRepo.listUnresolvedByType({
      type: 'task_due',
      afterId: resolveAfterId,
      limit: BATCH_SIZE,
    });
    if (pending.length === 0) {
      break;
    }
    for (const row of pending) {
      resolveAfterId = row.id;
      stats.processedCount += 1;
      try {
        const task = await ctx.db
          .prepare(
            `SELECT id, status, archived_at, due_at, assignee_account_id FROM task WHERE id = ?`,
          )
          .bind(row.entity_id)
          .first<{
            id: number;
            status: string;
            archived_at: string | null;
            due_at: string;
            assignee_account_id: number;
          }>();
        const expectedKey = task ? taskReminderKey(ctx, task.id, task.due_at) : null;
        const dueDate = task ? shanghaiToday(task.due_at) : null;
        const stillDue =
          task &&
          task.archived_at === null &&
          task.status === 'pending' &&
          dueDate !== null &&
          dueDate <= dueThrough &&
          eventKey(row.dedup_key) === expectedKey;
        if (!stillDue) {
          const resolved = await ctx.notificationRepo.resolveAfterRecalculation(row.id, ctx.nowIso);
          if (resolved) {
            stats.resolvedCount += 1;
          }
        }
      } catch (error) {
        recordError(stats, `task_resolve:${row.id}`, error);
      }
    }
    if (pending.length < BATCH_SIZE) {
      break;
    }
  }

  return stats;
}

async function runOpportunityNoNextActionJob(ctx: CronContext): Promise<JobStats> {
  const stats = emptyStats();

  try {
    const retiredStale = await ctx.notificationRepo.resolveAllUnresolvedByType(
      'opportunity_stale',
      ctx.nowIso,
    );
    stats.resolvedCount += retiredStale;
    stats.processedCount += retiredStale;
  } catch (error) {
    recordError(stats, 'opportunity_stale_retire', error);
  }

  let afterId = 0;

  while (true) {
    const rows = await ctx.db
      .prepare(
        `SELECT o.id, o.title, o.status, o.owner_account_id,
                o.next_action_summary, o.next_action_due_date,
                ou.name AS organization_name
         FROM opportunity o
         LEFT JOIN organization_unit ou ON ou.id = o.organization_unit_id
         WHERE o.archived_at IS NULL
           AND o.status = 'open'
           AND o.id > ?
         ORDER BY o.id ASC
         LIMIT ?`,
      )
      .bind(afterId, BATCH_SIZE)
      .all<{
        id: number;
        title: string;
        status: string;
        owner_account_id: number;
        next_action_summary: string | null;
        next_action_due_date: string | null;
        organization_name: string | null;
      }>();

    if (rows.results.length === 0) {
      break;
    }

    for (const opp of rows.results) {
      stats.processedCount += 1;
      afterId = opp.id;
      try {
        if (isMissingNextAction(opp.next_action_summary, opp.next_action_due_date)) {
          const dedupKey = `opportunity_no_next_action:opportunity:${opp.id}`;
          const orgPrefix = opp.organization_name ? `【${opp.organization_name}】` : '';
          const created = await createConfiguredNotification(ctx, {
            recipientAccountId: opp.owner_account_id,
            type: 'opportunity_no_next_action',
            title: '商机缺少下一步',
            message: `${orgPrefix}商机「${opp.title}」尚未填写下一步行动`,
            entityType: 'opportunity',
            entityId: opp.id,
            dedupKey,
            remindAt: ctx.nowIso,
            now: ctx.nowIso,
          });
          if (created) {
            stats.createdCount += 1;
          }
        }
      } catch (error) {
        recordError(stats, `opportunity:${opp.id}`, error);
      }
    }

    if (rows.results.length < BATCH_SIZE) {
      break;
    }
  }

  let resolveAfterId = 0;
  while (true) {
    const pending = await ctx.notificationRepo.listUnresolvedByType({
      type: 'opportunity_no_next_action',
      afterId: resolveAfterId,
      limit: BATCH_SIZE,
    });
    if (pending.length === 0) {
      break;
    }
    for (const row of pending) {
      resolveAfterId = row.id;
      stats.processedCount += 1;
      try {
        const opp = await ctx.db
          .prepare(
            `SELECT id, status, archived_at, owner_account_id,
                    next_action_summary, next_action_due_date
             FROM opportunity WHERE id = ?`,
          )
          .bind(row.entity_id)
          .first<{
            id: number;
            status: string;
            archived_at: string | null;
            owner_account_id: number;
            next_action_summary: string | null;
            next_action_due_date: string | null;
          }>();
        const stillValid =
          opp &&
          opp.archived_at === null &&
          opp.status === 'open' &&
          isMissingNextAction(opp.next_action_summary, opp.next_action_due_date) &&
          eventKey(row.dedup_key) === `opportunity_no_next_action:opportunity:${opp.id}`;
        if (!stillValid) {
          const resolved = await ctx.notificationRepo.resolveAfterRecalculation(row.id, ctx.nowIso);
          if (resolved) {
            stats.resolvedCount += 1;
          }
        }
      } catch (error) {
        recordError(stats, `opportunity_no_next_action_resolve:${row.id}`, error);
      }
    }
    if (pending.length < BATCH_SIZE) {
      break;
    }
  }

  return stats;
}

async function runServiceScheduleJob(ctx: CronContext): Promise<JobStats> {
  const stats = emptyStats();
  const tomorrow = shanghaiTomorrowBounds(ctx.nowIso);
  if (ctx.parameters.values['service.appointment_days'] === 0)
    tomorrow.start = new Date(Date.parse(tomorrow.start) - 86400000).toISOString();
  tomorrow.end = new Date(
    Date.parse(tomorrow.start) +
      Math.max(1, ctx.parameters.values['service.appointment_days'] as number) * 86400000,
  ).toISOString();
  let afterId = 0;

  while (true) {
    const rows = await ctx.db
      .prepare(
        `SELECT sc.id, sc.case_no, sc.subject, sc.scheduled_at, sc.owner_account_id,
                ou.name AS organization_name
         FROM service_case sc
         LEFT JOIN asset a ON a.id = sc.asset_id
         LEFT JOIN organization_unit ou ON ou.id = COALESCE(a.installed_organization_unit_id, a.owner_organization_unit_id)
         WHERE sc.archived_at IS NULL
           AND sc.scheduled_at IS NOT NULL
           AND sc.status NOT IN ('closed', 'cancelled')
           AND sc.scheduled_at >= ?
           AND sc.scheduled_at < ?
           AND sc.id > ?
         ORDER BY sc.id ASC
         LIMIT ?`,
      )
      .bind(tomorrow.start, tomorrow.end, afterId, BATCH_SIZE)
      .all<{
        id: number;
        case_no: string;
        subject: string;
        scheduled_at: string;
        owner_account_id: number;
        organization_name: string | null;
      }>();

    if (rows.results.length === 0) {
      break;
    }

    for (const row of rows.results) {
      stats.processedCount += 1;
      afterId = row.id;
      try {
        const dedupKey = `service_schedule:case:${row.id}:at:${row.scheduled_at}`;
        const orgPrefix = row.organization_name ? `【${row.organization_name}】` : '';
        const created = await createConfiguredNotification(ctx, {
          recipientAccountId: row.owner_account_id,
          type: 'service_schedule',
          title: '售后预约提醒',
          message: `${orgPrefix}售后事件 ${row.case_no}「${row.subject}」预约时间 ${row.scheduled_at}，已进入提前 ${ctx.parameters.values['service.appointment_days']} 天提醒窗口`,
          entityType: 'service_case',
          entityId: row.id,
          dedupKey,
          remindAt: ctx.nowIso,
          now: ctx.nowIso,
        });
        if (created) {
          stats.createdCount += 1;
        }
      } catch (error) {
        recordError(stats, `service_case:${row.id}`, error);
      }
    }

    if (rows.results.length < BATCH_SIZE) {
      break;
    }
  }

  let resolveAfterId = 0;
  while (true) {
    const pending = await ctx.notificationRepo.listUnresolvedByType({
      type: 'service_schedule',
      afterId: resolveAfterId,
      limit: BATCH_SIZE,
    });
    if (pending.length === 0) {
      break;
    }
    for (const row of pending) {
      resolveAfterId = row.id;
      stats.processedCount += 1;
      try {
        const serviceCase = await ctx.db
          .prepare(
            `SELECT id, archived_at, status, scheduled_at, owner_account_id FROM service_case WHERE id = ?`,
          )
          .bind(row.entity_id)
          .first<{
            id: number;
            archived_at: string | null;
            status: string;
            scheduled_at: string | null;
            owner_account_id: number;
          }>();
        const expectedKey =
          serviceCase && serviceCase.scheduled_at
            ? `service_schedule:case:${serviceCase.id}:at:${serviceCase.scheduled_at}`
            : null;
        const stillValid =
          serviceCase &&
          serviceCase.archived_at === null &&
          serviceCase.scheduled_at !== null &&
          !['closed', 'cancelled'].includes(serviceCase.status) &&
          serviceCase.scheduled_at >= tomorrow.start &&
          serviceCase.scheduled_at < tomorrow.end &&
          eventKey(row.dedup_key) === expectedKey;
        if (!stillValid) {
          const resolved = await ctx.notificationRepo.resolveAfterRecalculation(row.id, ctx.nowIso);
          if (resolved) {
            stats.resolvedCount += 1;
          }
        }
      } catch (error) {
        recordError(stats, `service_resolve:${row.id}`, error);
      }
    }
    if (pending.length < BATCH_SIZE) {
      break;
    }
  }

  return stats;
}

async function runMaintenanceCleanupJob(ctx: CronContext): Promise<JobStats> {
  const stats = emptyStats();
  const sessionCutoff = addUtcDays(ctx.nowIso, -30);
  const failedLoginCutoff = addUtcDays(ctx.nowIso, -30);
  const successLoginCutoff = addUtcDays(ctx.nowIso, -7);

  const cleanup = async (
    category: 'session' | 'login_attempt',
    predicate: string,
    params: string[],
    cutoffs: Record<string, string>,
  ) => {
    const audit = auditStatement({
      ...ctx.auditSource,
      action: 'maintenance.cleanup',
      entityType: 'job_run',
      entityId: ctx.auditSource.metadata!.jobRunId!,
      after: auditObjectSql({
        category: { sql: '?', params: [category] },
        affectedCount: { sql: 'COUNT(*)' },
        ...Object.fromEntries(
          Object.entries(cutoffs).map(([key, value]) => [key, { sql: '?', params: [value] }]),
        ),
      }),
      rowSource: { sql: `FROM ${category} WHERE ${predicate}`, params },
    });
    const results = await ctx.db.batch([
      ctx.db.prepare(audit.sql).bind(...audit.params),
      ctx.db.prepare(`DELETE FROM ${category} WHERE ${predicate}`).bind(...params),
    ]);
    stats.processedCount += results[1]!.meta.changes;
  };
  try {
    await cleanup(
      'session',
      'expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)',
      [sessionCutoff, sessionCutoff],
      { expiredBefore: sessionCutoff, revokedBefore: sessionCutoff },
    );
  } catch (error) {
    recordError(stats, 'session_cleanup', error);
  }
  try {
    await cleanup(
      'login_attempt',
      '(succeeded = 0 AND attempted_at < ?) OR (succeeded = 1 AND attempted_at < ?)',
      [failedLoginCutoff, successLoginCutoff],
      { failedBefore: failedLoginCutoff, successBefore: successLoginCutoff },
    );
  } catch (error) {
    recordError(stats, 'login_attempt_cleanup', error);
  }

  return stats;
}

async function runMaintenanceDueJob(ctx: CronContext): Promise<JobStats> {
  const stats = emptyStats();
  const defaults = new ProductMaintenanceService(ctx.db);
  let afterAssetId = 0;
  while (true) {
    const batch = await defaults.applyBatch(ctx.auditSource, afterAssetId);
    afterAssetId = batch.afterAssetId;
    if (!batch.hasMore) break;
  }
  const repo = new AssetMaintenanceRepository(ctx.db);
  let after = 0;
  while (true) {
    const rows = await repo.scan(after, BATCH_SIZE);
    if (!rows.length) break;
    for (const row of rows) {
      after = row.id;
      stats.processedCount++;
      try {
        const plan = publicMaintenancePlan(row, ctx.today, maintenanceDays(ctx, row.kind));
        if (
          !['due', 'overdue'].includes(plan.scheduleStatus) ||
          ctx.parameters.values[
            `notification.enabled.${row.kind === 'calibration' ? 'calibration_due' : 'consumable_due'}`
          ] === false
        )
          continue;
        const dedupKey = maintenanceDedupKey(plan);
        const created = await createConfiguredNotification(
          ctx,
          {
            recipientAccountId: plan.ownerAccountId,
            type: 'maintenance_due',
            title: '设备维护到期提醒',
            message: `【${plan.organizationName}】${plan.brand} ${plan.model}${plan.serialNo ? `（${plan.serialNo}）` : ''}：${plan.title}，计划日期 ${plan.nextDueDate}。请按需联系客户。`,
            entityType: 'asset',
            entityId: plan.assetId,
            dedupKey,
            remindAt: ctx.nowIso,
            now: ctx.nowIso,
          },
          row.kind === 'calibration' ? 'calibration_due' : 'consumable_due',
        );
        if (created) stats.createdCount++;
      } catch (error) {
        recordError(stats, `maintenance:${row.id}`, error);
      }
    }
  }
  let resolveAfter = 0;
  while (true) {
    const rows = await ctx.notificationRepo.listUnresolvedByType({
      type: 'maintenance_due',
      afterId: resolveAfter,
      limit: BATCH_SIZE,
    });
    if (!rows.length) break;
    const planIdFor = (key: string) => Number(/^maintenance_due:plan:(\d+):/.exec(key)?.[1]);
    const plans = await repo.findMany(
      rows.map((notification) => planIdFor(notification.dedup_key)).filter(Number.isFinite),
    );
    for (const notification of rows) {
      resolveAfter = notification.id;
      try {
        const row = plans.get(planIdFor(notification.dedup_key));
        const plan = row
          ? publicMaintenancePlan(row, ctx.today, maintenanceDays(ctx, row.kind))
          : null;
        const valid =
          row &&
          !row.archived_at &&
          !row.asset_archived_at &&
          plan &&
          ['due', 'overdue'].includes(plan.scheduleStatus) &&
          ctx.parameters.values[
            `notification.enabled.${row.kind === 'calibration' ? 'calibration_due' : 'consumable_due'}`
          ] !== false &&
          maintenanceDedupKey(plan) === eventKey(notification.dedup_key) &&
          matchesRecipientMode(
            ctx,
            notification.recipient_account_id,
            plan.ownerAccountId,
            row.kind === 'calibration' ? 'calibration_due' : 'consumable_due',
          ) &&
          permittedRecipient(ctx, notification.recipient_account_id, 'maintenance_due');
        if (
          !valid &&
          (await ctx.notificationRepo.resolveAfterRecalculation(notification.id, ctx.nowIso))
        )
          stats.resolvedCount++;
      } catch (error) {
        recordError(stats, `maintenance_resolve:${notification.id}`, error);
      }
    }
  }
  return stats;
}

const JOB_RUNNERS: Record<JobName, (ctx: CronContext) => Promise<JobStats>> = {
  warranty_expiry: runWarrantyExpiryJob,
  payment_overdue: runPaymentOverdueJob,
  task_due: runTaskDueJob,
  opportunity_no_next_action: runOpportunityNoNextActionJob,
  service_schedule: runServiceScheduleJob,
  maintenance_cleanup: runMaintenanceCleanupJob,
  maintenance_due: runMaintenanceDueJob,
};

export async function dispatchCronJobs(
  env: Env,
  scheduledTime: number,
  triggerSource?: AuditSource,
): Promise<void> {
  const nowIso = new Date(scheduledTime).toISOString();
  const scheduledFor = nowIso;
  let triggerOperationId: string | undefined;
  if (triggerSource) {
    const trigger = auditStatement({
      ...triggerSource,
      action: 'cron.trigger',
      entityType: 'system',
      entityId: null,
      after: { scheduledFor },
    });
    await env.DB.prepare(trigger.sql)
      .bind(...trigger.params)
      .run();
    triggerOperationId = trigger.operationId;
  }

  const parameters = await readBusinessParameters(env.DB);
  for (const jobName of JOB_NAMES) {
    const startedAt = new Date().toISOString();
    const operationId = crypto.randomUUID();
    const source: AuditSource = {
      accountId: triggerSource?.accountId ?? null,
      requestId: triggerSource?.requestId ?? `scheduled:${scheduledFor}`,
      ipHash: triggerSource?.ipHash ?? null,
      createdAt: startedAt,
      metadata: { operationId, causedByOperationId: triggerOperationId },
    };
    const jobRuns = new JobRunRepository(env.DB, source);
    const jobId = await jobRuns.tryStart(jobName, scheduledFor, startedAt);
    if (jobId === null) {
      console.log(
        JSON.stringify({
          jobName,
          scheduledFor,
          status: 'skipped',
          reason: 'JOB_ALREADY_PROCESSED',
        }),
      );
      continue;
    }

    let stats = emptyStats();
    let status: JobRunStatus = 'success';
    try {
      const ctx = await buildContext(
        env.DB,
        nowIso,
        {
          ...source,
          createdAt: nowIso,
          metadata: {
            causedByOperationId: operationId,
            jobRunId: jobId,
            actor:
              source.accountId === null
                ? { kind: 'system', jobRunId: jobId }
                : { kind: 'account', accountId: source.accountId },
          },
        },
        parameters,
      );
      stats = await JOB_RUNNERS[jobName](ctx);
      if (jobName === 'payment_overdue') await reconcilePaymentDue(ctx, stats);
      // Maintenance reconciles both the plan and recipients in one batch above.
      if (jobName !== 'maintenance_due')
        await reconcileConfiguredNotifications(ctx, jobName, stats);
      status = finalizeStatus(stats);
    } catch (error) {
      status = 'failed';
      recordError(stats, jobName, error);
    }

    await jobRuns.finish({
      id: jobId,
      status,
      processedCount: stats.processedCount,
      createdCount: stats.createdCount,
      resolvedCount: stats.resolvedCount,
      failedCount: stats.failedCount,
      errorSummary: errorSummary(stats),
      finishedAt: new Date().toISOString(),
    });

    console.log(
      JSON.stringify({
        jobName,
        scheduledFor,
        status,
        processedCount: stats.processedCount,
        createdCount: stats.createdCount,
        resolvedCount: stats.resolvedCount,
        failedCount: stats.failedCount,
      }),
    );
  }
}

export function toPublicJobRun(row: {
  id: number;
  job_name: string;
  scheduled_for: string;
  status: string;
  processed_count: number;
  created_count: number;
  resolved_count: number;
  failed_count: number;
  error_summary: string | null;
  started_at: string;
  finished_at: string | null;
}) {
  return {
    id: row.id,
    jobName: row.job_name,
    scheduledFor: row.scheduled_for,
    status: row.status as JobRunStatus,
    processedCount: row.processed_count,
    createdCount: row.created_count,
    resolvedCount: row.resolved_count,
    failedCount: row.failed_count,
    errorSummary: row.error_summary,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}
