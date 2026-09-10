import type { NotificationEntityType, NotificationType, PermissionModule } from '@ruiding/shared';

const NOTIFICATION_VIEW_MODULES: Record<NotificationType, readonly PermissionModule[]> = {
  warranty_expiry: ['asset'],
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
  constructor(private readonly db: D1Database) {}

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
    unreadOnly?: boolean;
    resolvedOnly?: boolean;
    type?: NotificationType;
    recipientIsAdmin: boolean;
  }): Promise<{ rows: NotificationRow[]; total: number }> {
    const where: string[] = ['recipient_account_id = ?', VISIBLE_TO_RECIPIENT_SQL];
    const params: unknown[] = [
      input.recipientAccountId,
      input.recipientIsAdmin ? 1 : 0,
      input.recipientAccountId,
    ];
    if (input.unreadOnly) {
      where.push('read_at IS NULL');
    }
    if (input.resolvedOnly) {
      where.push('resolved_at IS NOT NULL');
    } else if (input.unreadOnly) {
      where.push('resolved_at IS NULL');
    }
    if (input.type) {
      where.push('type = ?');
      params.push(input.type);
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

  async markRead(
    id: number,
    recipientAccountId: number,
    recipientIsAdmin: boolean,
    readAt: string,
  ): Promise<boolean> {
    const result = await this.db
      .prepare(
        `UPDATE notification SET read_at = ?
         WHERE id = ? AND recipient_account_id = ? AND read_at IS NULL
           AND ${VISIBLE_TO_RECIPIENT_SQL}`,
      )
      .bind(readAt, id, recipientAccountId, recipientIsAdmin ? 1 : 0, recipientAccountId)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async markUnread(
    id: number,
    recipientAccountId: number,
    recipientIsAdmin: boolean,
  ): Promise<boolean> {
    const result = await this.db
      .prepare(
        `UPDATE notification SET read_at = NULL
         WHERE id = ? AND recipient_account_id = ?
           AND ${VISIBLE_TO_RECIPIENT_SQL}`,
      )
      .bind(id, recipientAccountId, recipientIsAdmin ? 1 : 0, recipientAccountId)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async readAll(
    recipientAccountId: number,
    recipientIsAdmin: boolean,
    readAt: string,
  ): Promise<number> {
    const result = await this.db
      .prepare(
        `UPDATE notification SET read_at = ?
         WHERE recipient_account_id = ? AND read_at IS NULL
           AND ${VISIBLE_TO_RECIPIENT_SQL}`,
      )
      .bind(readAt, recipientAccountId, recipientIsAdmin ? 1 : 0, recipientAccountId)
      .run();
    return result.meta?.changes ?? 0;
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
    const result = await this.db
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
      )
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async resolveById(id: number, resolvedAt: string): Promise<boolean> {
    const result = await this.db
      .prepare(`UPDATE notification SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL`)
      .bind(resolvedAt, id)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async resolveByDedupKey(
    recipientAccountId: number,
    dedupKey: string,
    resolvedAt: string,
  ): Promise<boolean> {
    const result = await this.db
      .prepare(
        `UPDATE notification SET resolved_at = ?
         WHERE recipient_account_id = ? AND dedup_key = ? AND resolved_at IS NULL`,
      )
      .bind(resolvedAt, recipientAccountId, dedupKey)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async resolveAllUnresolvedByType(type: string, resolvedAt: string): Promise<number> {
    const result = await this.db
      .prepare(`UPDATE notification SET resolved_at = ? WHERE type = ? AND resolved_at IS NULL`)
      .bind(resolvedAt, type)
      .run();
    return result.meta?.changes ?? 0;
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
