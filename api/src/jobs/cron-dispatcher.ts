import type { JobName, JobRunStatus, OpportunityStage } from '@ruiding/shared';
import { JOB_NAMES, OPPORTUNITY_STAGE_LABELS, labelOf } from '@ruiding/shared';
import { JobRunRepository } from '../db/repositories/job-run.repository';
import { NotificationRepository } from '../db/repositories/notification.repository';
import { NotificationService } from '../modules/notification/notification.service';
import { addUtcDays } from '../lib/constants';
import {
  computeOpportunityHealth,
  isMissingNextAction,
  parseStaleDaysConfig,
} from '../lib/opportunity-math';
import { deriveInstallmentStatus, shanghaiToday } from '../lib/payment-status';

const BATCH_SIZE = 200;
const ERROR_SUMMARY_MAX = 2000;

const EFFECTIVE_RECEIVED_SQL = `COALESCE((
  SELECT SUM(r.amount_cents) FROM payment_receipt r
  WHERE r.payment_installment_id = i.id AND r.voided_at IS NULL
    AND r.reversal_of_receipt_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM payment_receipt rev
      WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
    )
), 0)`;

type JobStats = {
  processedCount: number;
  createdCount: number;
  resolvedCount: number;
  failedCount: number;
  errors: string[];
};

type CronContext = {
  db: D1Database;
  nowIso: string;
  today: string;
  warrantyDays: number;
  taskDueDays: number;
  staleDaysByStage: Record<OpportunityStage, number>;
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

async function readSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT value_json FROM system_setting WHERE key = ?')
    .bind(key)
    .first<{ value_json: string }>();
  return row?.value_json ?? null;
}

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (raw === null) {
    return fallback;
  }
  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 365) {
      return Math.trunc(value);
    }
  } catch {
    // fall through
  }
  return fallback;
}

function shanghaiDateFromIso(iso: string): string {
  return new Date(Date.parse(iso) + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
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

async function isActiveAccount(db: D1Database, accountId: number): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS ok FROM account WHERE id = ? AND is_active = 1')
    .bind(accountId)
    .first();
  return row !== null;
}

async function loadPaymentRecipients(db: D1Database): Promise<Set<number>> {
  const rows = await db
    .prepare(
      `SELECT DISTINCT a.id FROM account a
       LEFT JOIN account_permission p ON p.account_id = a.id AND p.module = 'contract'
       WHERE a.is_active = 1 AND (a.is_admin = 1 OR p.can_view = 1)`,
    )
    .all<{ id: number }>();
  return new Set(rows.results.map((row) => row.id));
}

async function buildContext(db: D1Database, nowIso: string): Promise<CronContext> {
  const [warrantyRaw, taskDueRaw, staleRaw] = await Promise.all([
    readSetting(db, 'notification.warranty_days'),
    readSetting(db, 'notification.task_due_days'),
    readSetting(db, 'opportunity.stale_days_by_stage'),
  ]);
  return {
    db,
    nowIso,
    today: shanghaiToday(nowIso),
    warrantyDays: parsePositiveInt(warrantyRaw, 30),
    taskDueDays: parsePositiveInt(taskDueRaw, 0),
    staleDaysByStage: parseStaleDaysConfig(staleRaw),
    notifications: new NotificationService(db),
    notificationRepo: new NotificationRepository(db),
  };
}

async function runWarrantyExpiryJob(ctx: CronContext): Promise<JobStats> {
  const stats = emptyStats();
  const horizon = addCalendarDays(ctx.today, ctx.warrantyDays);
  let afterId = 0;

  while (true) {
    const rows = await ctx.db
      .prepare(
        `SELECT a.id, a.brand, a.model, a.warranty_until, a.service_owner_account_id
         FROM asset a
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
      }>();

    if (rows.results.length === 0) {
      break;
    }

    for (const asset of rows.results) {
      stats.processedCount += 1;
      afterId = asset.id;
      try {
        if (!(await isActiveAccount(ctx.db, asset.service_owner_account_id))) {
          continue;
        }
        const dedupKey = `warranty_expiry:asset:${asset.id}:until:${asset.warranty_until}`;
        const created = await ctx.notifications.createIfAbsent({
          recipientAccountId: asset.service_owner_account_id,
          type: 'warranty_expiry',
          title: '设备保修即将到期',
          message: `${asset.brand} ${asset.model} 保修将于 ${asset.warranty_until} 到期`,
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
          (await isActiveAccount(ctx.db, asset.service_owner_account_id)) &&
          row.dedup_key === expectedKey;
        if (!stillValid) {
          const resolved = await ctx.notificationRepo.resolveById(row.id, ctx.nowIso);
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
  const contractManagers = await loadPaymentRecipients(ctx.db);
  let afterId = 0;

  while (true) {
    const rows = await ctx.db
      .prepare(
        `SELECT i.id, i.due_date, i.name, i.amount_cents, i.cancelled_at,
                c.contract_no, c.title, c.owner_account_id,
                ${EFFECTIVE_RECEIVED_SQL} AS received
         FROM payment_installment i
         JOIN contract c ON c.id = i.contract_id
         WHERE i.cancelled_at IS NULL
           AND c.archived_at IS NULL
           AND i.due_date < ?
           AND i.id > ?
         ORDER BY i.id ASC
         LIMIT ?`,
      )
      .bind(ctx.today, afterId, BATCH_SIZE)
      .all<{
        id: number;
        due_date: string;
        name: string;
        amount_cents: number;
        cancelled_at: string | null;
        contract_no: string;
        title: string;
        owner_account_id: number;
        received: number;
      }>();

    if (rows.results.length === 0) {
      break;
    }

    for (const row of rows.results) {
      stats.processedCount += 1;
      afterId = row.id;
      try {
        const derived = deriveInstallmentStatus({
          dueDate: row.due_date,
          amountCents: row.amount_cents,
          receivedCents: row.received,
          cancelled: row.cancelled_at !== null,
          todayShanghai: ctx.today,
        });
        if (derived.status !== 'overdue' && derived.status !== 'partial') {
          continue;
        }
        const recipients = new Set<number>(contractManagers);
        if (await isActiveAccount(ctx.db, row.owner_account_id)) {
          recipients.add(row.owner_account_id);
        }
        const dedupKey = `payment_overdue:installment:${row.id}:due:${row.due_date}`;
        for (const recipientId of recipients) {
          const created = await ctx.notifications.createIfAbsent({
            recipientAccountId: recipientId,
            type: 'payment_overdue',
            title: '回款逾期提醒',
            message: `合同 ${row.contract_no} 期次「${row.name}」已逾期（到期日 ${row.due_date}）`,
            entityType: 'payment_installment',
            entityId: row.id,
            dedupKey,
            remindAt: ctx.nowIso,
            now: ctx.nowIso,
          });
          if (created) {
            stats.createdCount += 1;
          }
        }
      } catch (error) {
        recordError(stats, `installment:${row.id}`, error);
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
        const installment = await ctx.db
          .prepare(
            `SELECT i.id, i.due_date, i.amount_cents, i.cancelled_at,
                    ${EFFECTIVE_RECEIVED_SQL} AS received
             FROM payment_installment i
             WHERE i.id = ?`,
          )
          .bind(row.entity_id)
          .first<{
            id: number;
            due_date: string;
            amount_cents: number;
            cancelled_at: string | null;
            received: number;
          }>();
        const expectedKey = installment
          ? `payment_overdue:installment:${installment.id}:due:${installment.due_date}`
          : null;
        const derived =
          installment && installment.cancelled_at === null
            ? deriveInstallmentStatus({
                dueDate: installment.due_date,
                amountCents: installment.amount_cents,
                receivedCents: installment.received,
                cancelled: false,
                todayShanghai: ctx.today,
              })
            : null;
        const stillOverdue =
          derived !== null &&
          (derived.status === 'overdue' || derived.status === 'partial') &&
          installment!.due_date < ctx.today &&
          row.dedup_key === expectedKey;
        if (!stillOverdue) {
          const resolved = await ctx.notificationRepo.resolveById(row.id, ctx.nowIso);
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

async function runTaskDueJob(ctx: CronContext): Promise<JobStats> {
  const stats = emptyStats();
  const dueThrough = addCalendarDays(ctx.today, ctx.taskDueDays);
  let afterId = 0;

  while (true) {
    const rows = await ctx.db
      .prepare(
        `SELECT t.id, t.title, t.due_at, t.assignee_account_id
         FROM task t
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
      }>();

    if (rows.results.length === 0) {
      break;
    }

    for (const task of rows.results) {
      stats.processedCount += 1;
      afterId = task.id;
      try {
        const dueDate = shanghaiDateFromIso(task.due_at);
        if (dueDate > dueThrough) {
          continue;
        }
        if (!(await isActiveAccount(ctx.db, task.assignee_account_id))) {
          continue;
        }
        const dedupKey = `task_due:task:${task.id}:due:${task.due_at}`;
        const created = await ctx.notifications.createIfAbsent({
          recipientAccountId: task.assignee_account_id,
          type: 'task_due',
          title: '待办到期提醒',
          message: `待办「${task.title}」已到期或即将到期`,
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
        const expectedKey = task ? `task_due:task:${task.id}:due:${task.due_at}` : null;
        const dueDate = task ? shanghaiDateFromIso(task.due_at) : null;
        const stillDue =
          task &&
          task.archived_at === null &&
          task.status === 'pending' &&
          dueDate !== null &&
          dueDate <= dueThrough &&
          (await isActiveAccount(ctx.db, task.assignee_account_id)) &&
          row.dedup_key === expectedKey;
        if (!stillDue) {
          const resolved = await ctx.notificationRepo.resolveById(row.id, ctx.nowIso);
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

async function runOpportunityStaleJob(ctx: CronContext): Promise<JobStats> {
  const stats = emptyStats();
  let afterId = 0;

  while (true) {
    const rows = await ctx.db
      .prepare(
        `SELECT o.id, o.title, o.stage, o.status, o.owner_account_id, o.current_blocker,
                o.next_action_summary, o.next_action_due_date,
                o.last_meaningful_activity_at, o.created_at
         FROM opportunity o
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
        stage: string;
        status: string;
        owner_account_id: number;
        current_blocker: string | null;
        next_action_summary: string | null;
        next_action_due_date: string | null;
        last_meaningful_activity_at: string | null;
        created_at: string;
      }>();

    if (rows.results.length === 0) {
      break;
    }

    for (const opp of rows.results) {
      stats.processedCount += 1;
      afterId = opp.id;
      try {
        if (!(await isActiveAccount(ctx.db, opp.owner_account_id))) {
          continue;
        }
        const stage = opp.stage as OpportunityStage;
        const threshold = ctx.staleDaysByStage[stage];
        const anchor = opp.last_meaningful_activity_at ?? opp.created_at;
        const { health } = computeOpportunityHealth({
          currentBlocker: opp.current_blocker,
          stage,
          lastMeaningfulActivityAt: opp.last_meaningful_activity_at,
          createdAt: opp.created_at,
          now: ctx.nowIso,
          staleDaysByStage: ctx.staleDaysByStage,
        });

        if (health === 'stale') {
          const dedupKey = `opportunity_stale:opportunity:${opp.id}:stage:${stage}:threshold:${threshold}:anchor:${anchor}`;
          const created = await ctx.notifications.createIfAbsent({
            recipientAccountId: opp.owner_account_id,
            type: 'opportunity_stale',
            title: '商机停滞提醒',
            message: `商机「${opp.title}」在「${labelOf(OPPORTUNITY_STAGE_LABELS, stage)}」阶段已超过 ${threshold} 天未推进`,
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

        if (isMissingNextAction(opp.next_action_summary, opp.next_action_due_date)) {
          const dedupKey = `opportunity_no_next_action:opportunity:${opp.id}`;
          const created = await ctx.notifications.createIfAbsent({
            recipientAccountId: opp.owner_account_id,
            type: 'opportunity_no_next_action',
            title: '商机缺少下一步',
            message: `商机「${opp.title}」尚未填写下一步行动`,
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

  for (const type of ['opportunity_stale', 'opportunity_no_next_action'] as const) {
    let resolveAfterId = 0;
    while (true) {
      const pending = await ctx.notificationRepo.listUnresolvedByType({
        type,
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
              `SELECT id, title, stage, status, archived_at, owner_account_id, current_blocker,
                      next_action_summary, next_action_due_date,
                      last_meaningful_activity_at, created_at
               FROM opportunity WHERE id = ?`,
            )
            .bind(row.entity_id)
            .first<{
              id: number;
              title: string;
              stage: string;
              status: string;
              archived_at: string | null;
              owner_account_id: number;
              current_blocker: string | null;
              next_action_summary: string | null;
              next_action_due_date: string | null;
              last_meaningful_activity_at: string | null;
              created_at: string;
            }>();
          let stillValid = false;
          if (
            opp &&
            opp.archived_at === null &&
            opp.status === 'open' &&
            (await isActiveAccount(ctx.db, opp.owner_account_id))
          ) {
            const stage = opp.stage as OpportunityStage;
            const threshold = ctx.staleDaysByStage[stage];
            const anchor = opp.last_meaningful_activity_at ?? opp.created_at;
            if (type === 'opportunity_stale') {
              const expectedKey = `opportunity_stale:opportunity:${opp.id}:stage:${stage}:threshold:${threshold}:anchor:${anchor}`;
              const { health } = computeOpportunityHealth({
                currentBlocker: opp.current_blocker,
                stage,
                lastMeaningfulActivityAt: opp.last_meaningful_activity_at,
                createdAt: opp.created_at,
                now: ctx.nowIso,
                staleDaysByStage: ctx.staleDaysByStage,
              });
              stillValid = health === 'stale' && row.dedup_key === expectedKey;
            } else {
              stillValid =
                isMissingNextAction(opp.next_action_summary, opp.next_action_due_date) &&
                row.dedup_key === `opportunity_no_next_action:opportunity:${opp.id}`;
            }
          }
          if (!stillValid) {
            const resolved = await ctx.notificationRepo.resolveById(row.id, ctx.nowIso);
            if (resolved) {
              stats.resolvedCount += 1;
            }
          }
        } catch (error) {
          recordError(stats, `${type}_resolve:${row.id}`, error);
        }
      }
      if (pending.length < BATCH_SIZE) {
        break;
      }
    }
  }

  return stats;
}

async function runServiceScheduleJob(ctx: CronContext): Promise<JobStats> {
  const stats = emptyStats();
  const tomorrow = shanghaiTomorrowBounds(ctx.nowIso);
  let afterId = 0;

  while (true) {
    const rows = await ctx.db
      .prepare(
        `SELECT sc.id, sc.case_no, sc.subject, sc.scheduled_at, sc.owner_account_id
         FROM service_case sc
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
      }>();

    if (rows.results.length === 0) {
      break;
    }

    for (const row of rows.results) {
      stats.processedCount += 1;
      afterId = row.id;
      try {
        if (!(await isActiveAccount(ctx.db, row.owner_account_id))) {
          continue;
        }
        const dedupKey = `service_schedule:case:${row.id}:at:${row.scheduled_at}`;
        const created = await ctx.notifications.createIfAbsent({
          recipientAccountId: row.owner_account_id,
          type: 'service_schedule',
          title: '售后预约提醒',
          message: `售后事件 ${row.case_no}「${row.subject}」将于明日预约处理`,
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
          (await isActiveAccount(ctx.db, serviceCase.owner_account_id)) &&
          row.dedup_key === expectedKey;
        if (!stillValid) {
          const resolved = await ctx.notificationRepo.resolveById(row.id, ctx.nowIso);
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

  try {
    const sessions = await ctx.db
      .prepare(
        `DELETE FROM session
         WHERE expires_at < ?
            OR (revoked_at IS NOT NULL AND revoked_at < ?)`,
      )
      .bind(sessionCutoff, sessionCutoff)
      .run();
    stats.processedCount += sessions.meta?.changes ?? 0;
  } catch (error) {
    recordError(stats, 'session_cleanup', error);
  }

  try {
    const attempts = await ctx.db
      .prepare(
        `DELETE FROM login_attempt
         WHERE (succeeded = 0 AND attempted_at < ?)
            OR (succeeded = 1 AND attempted_at < ?)`,
      )
      .bind(failedLoginCutoff, successLoginCutoff)
      .run();
    stats.processedCount += attempts.meta?.changes ?? 0;
  } catch (error) {
    recordError(stats, 'login_attempt_cleanup', error);
  }

  return stats;
}

const JOB_RUNNERS: Record<JobName, (ctx: CronContext) => Promise<JobStats>> = {
  warranty_expiry: runWarrantyExpiryJob,
  payment_overdue: runPaymentOverdueJob,
  task_due: runTaskDueJob,
  opportunity_stale: runOpportunityStaleJob,
  service_schedule: runServiceScheduleJob,
  maintenance_cleanup: runMaintenanceCleanupJob,
};

export async function dispatchCronJobs(env: Env, scheduledTime: number): Promise<void> {
  const nowIso = new Date(scheduledTime).toISOString();
  const scheduledFor = nowIso;
  const ctx = await buildContext(env.DB, nowIso);
  const jobRuns = new JobRunRepository(env.DB);

  for (const jobName of JOB_NAMES) {
    const startedAt = new Date().toISOString();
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
      stats = await JOB_RUNNERS[jobName](ctx);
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
