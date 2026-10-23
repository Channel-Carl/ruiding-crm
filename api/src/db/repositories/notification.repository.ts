import {
  auditObjectSql,
  auditStatement,
  requireAuditSource,
  type AuditSource,
} from '../transaction/audit-and-settings';

const NOTIFICATION_AUDIT_COLUMNS = {
  id: 'id',
  recipientAccountId: 'recipient_account_id',
  type: 'type',
  entityType: 'entity_type',
  entityId: 'entity_id',
  dedupKey: 'dedup_key',
  remindAt: 'remind_at',
  readAt: 'read_at',
  resolvedAt: 'resolved_at',
  createdAt: 'created_at',
};
function notificationSnapshot(overrides: Record<string, { sql: string; params?: unknown[] }> = {}) {
  return auditObjectSql({
    ...Object.fromEntries(
      Object.entries(NOTIFICATION_AUDIT_COLUMNS).map(([key, column]) => [
        key,
        { sql: `notification.${column}` },
      ]),
    ),
    ...overrides,
  });
}

import type { NotificationEntityType, NotificationType, PermissionModule } from '@ruiding/shared';

const NOTIFICATION_VIEW_MODULES: Record<NotificationType, readonly PermissionModule[]> = {
  warranty_expiry: ['asset'],
  maintenance_due: ['asset'],
  payment_overdue: ['payment'],
  task_due: ['work'],
  opportunity_stale: ['opportunity', 'research'],
  opportunity_no_next_action: ['opportunity', 'research'],
  service_schedule: ['service'],
  system: [],
};

const VISIBLE_TO_RECIPIENT_SQL = `(
  ? = 1
  OR notification.type = 'system'
  OR EXISTS (
    SELECT 1 FROM account_permission notification_permission
    WHERE notification_permission.account_id = ?
      AND notification_permission.can_view = 1
      AND (
        (notification.type = 'warranty_expiry' AND notification_permission.module = 'asset')
        OR (notification.type = 'maintenance_due' AND notification_permission.module = 'asset')
        OR (notification.type = 'payment_overdue' AND notification_permission.module = 'payment')
        OR (notification.type = 'task_due' AND notification_permission.module = 'work')
        OR (
          notification.type IN ('opportunity_stale', 'opportunity_no_next_action')
          AND notification_permission.module IN ('opportunity', 'research')
        )
        OR (notification.type = 'service_schedule' AND notification_permission.module = 'service')
      )
  )
)`;

export type NotificationRow = {
  id: number;
  recipient_account_id: number;
  type: string;
  title: string;
  message: string;
  entity_type: string;
  entity_id: number | null;
  dedup_key: string;
  remind_at: string;
  read_at: string | null;
  resolved_at: string | null;
  created_at: string;
};

export type CreateNotificationInput = {
  recipientAccountId: number;
  type: NotificationType;
  title: string;
  message: string;
  entityType: NotificationEntityType;
  entityId: number | null;
  dedupKey: string;
  remindAt: string;
  createdAt: string;
};

export class NotificationRepository {
  constructor(
    private readonly db: D1Database,
    private readonly source?: AuditSource,
  ) {}

  private async mutate(
    where: string,
    params: unknown[],
    column: 'read_at' | 'resolved_at',
    value: string | null,
    action: string,
    reason?: string,
  ): Promise<number> {
    const source = requireAuditSource(this.source);
    const field = column === 'read_at' ? 'readAt' : 'resolvedAt';
    const audit = auditStatement({
      ...source,
      action,
      entityType: 'notification',
      entityId: { sql: 'notification.id', params: [] },
      before: notificationSnapshot(),
      after: notificationSnapshot({ [field]: { sql: '?', params: [value] } }),
      reason,
      rowSource: { sql: `FROM notification WHERE ${where}`, params },
    });
    const results = await this.db.batch([
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(`UPDATE notification SET ${column} = ? WHERE ${where}`)
        .bind(value, ...params),
    ]);
    return results[1]!.meta.changes;
  }

  findById(id: number): Promise<NotificationRow | null> {
    return this.db
      .prepare('SELECT * FROM notification WHERE id = ?')
      .bind(id)
      .first<NotificationRow>();
  }

  findByIdForRecipient(
    id: number,
    recipientAccountId: number,
    recipientIsAdmin: boolean,
  ): Promise<NotificationRow | null> {
    return this.db
      .prepare(
        `SELECT * FROM notification
         WHERE id = ? AND recipient_account_id = ? AND ${VISIBLE_TO_RECIPIENT_SQL}`,
      )
      .bind(id, recipientAccountId, recipientIsAdmin ? 1 : 0, recipientAccountId)
      .first<NotificationRow>();
  }

  async list(input: {
    recipientAccountId: number;
    page: number;
    pageSize: number;
    status?: 'all' | 'unread' | 'read' | 'resolved';
    unreadOnly?: boolean;
    resolvedOnly?: boolean;
    type?: NotificationType;
    q?: string;
    category?: string;
    recipientIsAdmin: boolean;
  }): Promise<{ rows: NotificationRow[]; total: number }> {
    const where: string[] = ['recipient_account_id = ?', VISIBLE_TO_RECIPIENT_SQL];
    const params: unknown[] = [
      input.recipientAccountId,
      input.recipientIsAdmin ? 1 : 0,
      input.recipientAccountId,
    ];
    if (input.status === 'unread') {
      where.push('read_at IS NULL AND resolved_at IS NULL');
    } else if (input.status === 'read') {
      where.push('read_at IS NOT NULL AND resolved_at IS NULL');
    } else if (input.status === 'resolved') {
      where.push('resolved_at IS NOT NULL');
    } else {
      if (input.unreadOnly) {
        where.push('read_at IS NULL AND resolved_at IS NULL');
      }
      if (input.resolvedOnly) {
        where.push('resolved_at IS NOT NULL');
      }
    }
    if (input.type) {
      where.push('type = ?');
      params.push(input.type);
    }
    if (input.category) {
      if (input.category === 'payment_overdue') {
        where.push("type = 'payment_overdue'");
      } else if (input.category === 'task_due') {
        where.push("type = 'task_due'");
      } else if (input.category === 'contract') {
        where.push(
          "(type = 'payment_overdue' OR entity_type = 'payment_installment' OR message LIKE '%合同%')",
        );
      } else if (input.category === 'service') {
        where.push(
          "(type IN ('service_schedule', 'warranty_expiry') OR entity_type IN ('service_case', 'asset'))",
        );
      }
    }
    if (input.q && input.q.trim()) {
      const term = `%${input.q.trim()}%`;
      const fixedParamCount = params.length;
      where.push(`(
        notification.title LIKE ? OR notification.message LIKE ?
        OR EXISTS (
          SELECT 1 FROM asset a
          LEFT JOIN organization_unit ou ON ou.id = COALESCE(a.installed_organization_unit_id, a.owner_organization_unit_id)
          LEFT JOIN contact ct ON ct.id = a.custodian_contact_id
          WHERE notification.entity_type = 'asset' AND a.id = notification.entity_id
            AND (ou.name LIKE ? OR ct.name LIKE ? OR COALESCE(a.serial_no, a.model, a.brand) LIKE ?)
        )
        OR EXISTS (
          SELECT 1 FROM task t
          LEFT JOIN organization_unit ou ON ou.id = t.organization_unit_id
          LEFT JOIN contact ct ON ct.id = t.contact_id
          LEFT JOIN opportunity opp ON opp.id = t.opportunity_id
          LEFT JOIN organization_unit opp_ou ON opp_ou.id = opp.organization_unit_id
          LEFT JOIN contact opp_ct ON opp_ct.id = opp.primary_contact_id
          WHERE notification.entity_type = 'task' AND t.id = notification.entity_id
            AND (ou.name LIKE ? OR ct.name LIKE ? OR opp_ou.name LIKE ? OR opp_ct.name LIKE ?)
        )
        OR EXISTS (
          SELECT 1 FROM opportunity o
          LEFT JOIN organization_unit ou ON ou.id = o.organization_unit_id
          LEFT JOIN contact ct ON ct.id = o.primary_contact_id
          WHERE notification.entity_type = 'opportunity' AND o.id = notification.entity_id
            AND (ou.name LIKE ? OR ct.name LIKE ?)
        )
        OR EXISTS (
          SELECT 1 FROM payment_installment pi
          JOIN contract c ON c.id = pi.contract_id
          WHERE notification.entity_type = 'payment_installment' AND pi.id = notification.entity_id
            AND (
              c.contract_no LIKE ?
              OR (SELECT name_snapshot FROM contract_party WHERE contract_id = c.id AND role = 'buyer' LIMIT 1) LIKE ?
              OR (SELECT contact_snapshot FROM contract_party WHERE contract_id = c.id AND role = 'buyer' LIMIT 1) LIKE ?
              OR (SELECT name_snapshot FROM contract_party WHERE contract_id = c.id AND role = 'end_user' LIMIT 1) LIKE ?
              OR (SELECT contact_snapshot FROM contract_party WHERE contract_id = c.id AND role = 'end_user' LIMIT 1) LIKE ?
            )
        )
        OR EXISTS (
          SELECT 1 FROM service_case sc
          LEFT JOIN asset a ON a.id = sc.asset_id
          LEFT JOIN organization_unit ou ON ou.id = COALESCE(a.installed_organization_unit_id, a.owner_organization_unit_id)
          LEFT JOIN contact ct ON ct.id = sc.reported_by_contact_id
          LEFT JOIN contact a_ct ON a_ct.id = a.custodian_contact_id
          WHERE notification.entity_type = 'service_case' AND sc.id = notification.entity_id
            AND (ou.name LIKE ? OR ct.name LIKE ? OR a_ct.name LIKE ?)
        )
      )`);
      const searchPlaceholders = (where.join(' AND ').match(/\?/g)?.length ?? 0) - fixedParamCount;
      for (let index = 0; index < searchPlaceholders; index += 1) {
        params.push(term);
      }
    }
    const whereClause = `WHERE ${where.join(' AND ')}`;
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM notification ${whereClause}`)
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT * FROM notification ${whereClause}
         ORDER BY remind_at DESC, id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<NotificationRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
  }

  countUnread(recipientAccountId: number, recipientIsAdmin: boolean): Promise<number> {
    return this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM notification
         WHERE recipient_account_id = ?
           AND read_at IS NULL
           AND resolved_at IS NULL
           AND ${VISIBLE_TO_RECIPIENT_SQL}`,
      )
      .bind(recipientAccountId, recipientIsAdmin ? 1 : 0, recipientAccountId)
      .first<{ count: number }>()
      .then((row) => row?.count ?? 0);
  }

  async stats(
    recipientAccountId: number,
    recipientIsAdmin: boolean,
  ): Promise<{
    totalCount: number;
    unreadCount: number;
    readCount: number;
    pendingTaskCount: number;
    resolvedCount: number;
  }> {
    const row = await this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_count,
           COUNT(CASE WHEN read_at IS NULL AND resolved_at IS NULL THEN 1 END) AS unread_count,
           COUNT(CASE WHEN read_at IS NOT NULL AND resolved_at IS NULL THEN 1 END) AS read_count,
           COUNT(CASE WHEN type = 'task_due' AND resolved_at IS NULL THEN 1 END) AS pending_task_count,
           COUNT(CASE WHEN resolved_at IS NOT NULL THEN 1 END) AS resolved_count
         FROM notification
         WHERE recipient_account_id = ?
           AND ${VISIBLE_TO_RECIPIENT_SQL}`,
      )
      .bind(recipientAccountId, recipientIsAdmin ? 1 : 0, recipientAccountId)
      .first<{
        total_count: number;
        unread_count: number;
        read_count: number;
        pending_task_count: number;
        resolved_count: number;
      }>();
    return {
      totalCount: row?.total_count ?? 0,
      unreadCount: row?.unread_count ?? 0,
      readCount: row?.read_count ?? 0,
      pendingTaskCount: row?.pending_task_count ?? 0,
      resolvedCount: row?.resolved_count ?? 0,
    };
  }

  async batchMarkRead(
    ids: number[],
    recipientAccountId: number,
    recipientIsAdmin: boolean,
    readAt: string,
  ): Promise<number> {
    if (ids.length === 0) return 0;
    return this.mutate(
      `id IN (SELECT value FROM json_each(?)) AND recipient_account_id = ? AND read_at IS NULL AND ${VISIBLE_TO_RECIPIENT_SQL}`,
      [JSON.stringify(ids), recipientAccountId, recipientIsAdmin ? 1 : 0, recipientAccountId],
      'read_at',
      readAt,
      'notification.read',
    );
  }

  async batchMarkUnread(
    ids: number[],
    recipientAccountId: number,
    recipientIsAdmin: boolean,
  ): Promise<number> {
    if (ids.length === 0) return 0;
    return this.mutate(
      `id IN (SELECT value FROM json_each(?)) AND recipient_account_id = ? AND read_at IS NOT NULL AND ${VISIBLE_TO_RECIPIENT_SQL}`,
      [JSON.stringify(ids), recipientAccountId, recipientIsAdmin ? 1 : 0, recipientAccountId],
      'read_at',
      null,
      'notification.unread',
    );
  }

  async markRead(
    id: number,
    recipientAccountId: number,
    recipientIsAdmin: boolean,
    readAt: string,
  ): Promise<boolean> {
    return (await this.batchMarkRead([id], recipientAccountId, recipientIsAdmin, readAt)) > 0;
  }

  async markUnread(
    id: number,
    recipientAccountId: number,
    recipientIsAdmin: boolean,
  ): Promise<boolean> {
    return (await this.batchMarkUnread([id], recipientAccountId, recipientIsAdmin)) > 0;
  }

  async readAll(
    recipientAccountId: number,
    recipientIsAdmin: boolean,
    readAt: string,
  ): Promise<number> {
    return this.mutate(
      `recipient_account_id = ? AND read_at IS NULL AND ${VISIBLE_TO_RECIPIENT_SQL}`,
      [recipientAccountId, recipientIsAdmin ? 1 : 0, recipientAccountId],
      'read_at',
      readAt,
      'notification.read',
    );
  }

  /** INSERT with dedup via uq_notification_dedup; returns true when a new row was created. */
  async create(input: CreateNotificationInput): Promise<boolean> {
    const requiredModules = NOTIFICATION_VIEW_MODULES[input.type];
    const permissionSql =
      requiredModules.length === 0
        ? '1 = 1'
        : `a.is_admin = 1 OR EXISTS (
            SELECT 1 FROM account_permission notification_permission
            WHERE notification_permission.account_id = a.id
              AND notification_permission.can_view = 1
              AND notification_permission.module IN (${requiredModules.map(() => '?').join(', ')})
          )`;
    const source = requireAuditSource(this.source);
    const insert = this.db
      .prepare(
        `INSERT OR IGNORE INTO notification (
          recipient_account_id, type, title, message, entity_type, entity_id,
          dedup_key, remind_at, created_at
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM account a
          WHERE a.id = ? AND a.is_active = 1 AND (${permissionSql})
        )`,
      )
      .bind(
        input.recipientAccountId,
        input.type,
        input.title,
        input.message,
        input.entityType,
        input.entityId,
        input.dedupKey,
        input.remindAt,
        input.createdAt,
        input.recipientAccountId,
        ...requiredModules,
      );
    const audit = auditStatement({
      ...source,
      action: 'notification.create',
      entityType: 'notification',
      entityId: { sql: 'notification.id', params: [] },
      after: notificationSnapshot(),
      rowSource: {
        sql: 'FROM notification WHERE id = last_insert_rowid() AND changes() = 1',
        params: [],
      },
    });
    const results = await this.db.batch([insert, this.db.prepare(audit.sql).bind(...audit.params)]);
    return results[0]!.meta.changes === 1;
  }

  async resolveById(id: number, resolvedAt: string, reason?: string): Promise<boolean> {
    const row = await this.findById(id);
    if (!row) return false;
    if (row.resolved_at !== null) {
      const latest = await this.db
        .prepare(
          `SELECT action FROM audit_log WHERE entity_type='notification' AND entity_id=? AND action IN ('notification.resolve','notification.recalculate_resolve') ORDER BY id DESC LIMIT 1`,
        )
        .bind(id)
        .first<{ action: string }>();
      if (latest?.action !== 'notification.recalculate_resolve') return false;
    }
    return (
      (await this.mutate(
        'id=? AND resolved_at IS ?',
        [id, row.resolved_at],
        'resolved_at',
        resolvedAt,
        'notification.resolve',
        reason,
      )) > 0
    );
  }

  async resolveByDedupKey(
    recipientAccountId: number,
    dedupKey: string,
    resolvedAt: string,
  ): Promise<boolean> {
    return (
      (await this.mutate(
        'recipient_account_id = ? AND dedup_key = ? AND resolved_at IS NULL',
        [recipientAccountId, dedupKey],
        'resolved_at',
        resolvedAt,
        'notification.resolve',
      )) > 0
    );
  }

  async resolveAfterRecalculation(id: number, resolvedAt: string): Promise<boolean> {
    return (
      (await this.mutate(
        'id=? AND resolved_at IS NULL',
        [id],
        'resolved_at',
        resolvedAt,
        'notification.recalculate_resolve',
        '提醒条件或接收范围已变化',
      )) > 0
    );
  }

  /** Only the latest processing action may reopen an automatically retired event. */
  async reopenAfterRecalculation(recipientAccountId: number, dedupKey: string): Promise<number> {
    return this.mutate(
      `recipient_account_id=? AND dedup_key=? AND resolved_at IS NOT NULL
      AND (SELECT a.action FROM audit_log a WHERE a.entity_type='notification' AND a.entity_id=notification.id AND a.action IN ('notification.resolve','notification.recalculate_resolve') ORDER BY a.id DESC LIMIT 1)='notification.recalculate_resolve'`,
      [recipientAccountId, dedupKey],
      'resolved_at',
      null,
      'notification.reopen',
    );
  }

  /** Existing maintenance pause/resume behavior; keep the read state. */
  async reopenMaintenance(recipientAccountId: number, dedupKey: string): Promise<number> {
    return this.mutate(
      "recipient_account_id=? AND dedup_key=? AND type='maintenance_due' AND resolved_at IS NOT NULL",
      [recipientAccountId, dedupKey],
      'resolved_at',
      null,
      'notification.reopen',
    );
  }

  async resolveAllUnresolvedByType(type: string, resolvedAt: string): Promise<number> {
    return this.mutate(
      'type = ? AND resolved_at IS NULL',
      [type],
      'resolved_at',
      resolvedAt,
      'notification.resolve',
    );
  }

  async listUnresolvedByType(input: {
    type: NotificationType;
    afterId: number;
    limit: number;
  }): Promise<NotificationRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT * FROM notification
         WHERE type = ? AND resolved_at IS NULL AND id > ?
         ORDER BY id ASC
         LIMIT ?`,
      )
      .bind(input.type, input.afterId, input.limit)
      .all<NotificationRow>();
    return rows.results;
  }
}
