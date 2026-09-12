import type { NotificationEntityType, NotificationType } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import {
  NotificationRepository,
  type NotificationRow,
} from '../../db/repositories/notification.repository';

export function toPublicNotification(row: NotificationRow) {
  return {
    id: row.id,
    type: row.type as NotificationType,
    title: row.title,
    message: row.message,
    entityType: row.entity_type as NotificationEntityType,
    entityId: row.entity_id,
    remindAt: row.remind_at,
    readAt: row.read_at,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
  };
}

export class NotificationService {
  constructor(private readonly db: D1Database) {}

  private repo(): NotificationRepository {
    return new NotificationRepository(this.db);
  }

  private assertRecipient(
    row: NotificationRow | null,
    recipientAccountId: number,
  ): NotificationRow {
    if (!row || row.recipient_account_id !== recipientAccountId) {
      throw new AppError(
        'NOTIFICATION_ACCESS_DENIED',
        '你没有权限看这条通知。请刷新通知列表后再试。',
      );
    }
    return row;
  }

  async list(input: {
    recipientAccountId: number;
    recipientIsAdmin: boolean;
    page: number;
    pageSize: number;
    status?: 'all' | 'unread' | 'read' | 'resolved';
    unreadOnly?: boolean;
    resolvedOnly?: boolean;
    type?: NotificationType;
    q?: string;
    category?: string;
  }) {
    const { rows, total } = await this.repo().list(input);
    return {
      items: rows.map(toPublicNotification),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  async unreadCount(
    recipientAccountId: number,
    recipientIsAdmin: boolean,
  ): Promise<{ count: number }> {
    const count = await this.repo().countUnread(recipientAccountId, recipientIsAdmin);
    return { count };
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
    return this.repo().stats(recipientAccountId, recipientIsAdmin);
  }

  async batchMarkRead(input: {
    ids: number[];
    recipientAccountId: number;
    recipientIsAdmin: boolean;
    now: string;
  }): Promise<{ updated: number }> {
    const updated = await this.repo().batchMarkRead(
      input.ids,
      input.recipientAccountId,
      input.recipientIsAdmin,
      input.now,
    );
    return { updated };
  }

  async batchMarkUnread(input: {
    ids: number[];
    recipientAccountId: number;
    recipientIsAdmin: boolean;
  }): Promise<{ updated: number }> {
    const updated = await this.repo().batchMarkUnread(
      input.ids,
      input.recipientAccountId,
      input.recipientIsAdmin,
    );
    return { updated };
  }

  async markRead(input: {
    id: number;
    recipientAccountId: number;
    recipientIsAdmin: boolean;
    now: string;
  }) {
    const row = await this.repo().findByIdForRecipient(
      input.id,
      input.recipientAccountId,
      input.recipientIsAdmin,
    );
    this.assertRecipient(row, input.recipientAccountId);
    await this.repo().markRead(
      input.id,
      input.recipientAccountId,
      input.recipientIsAdmin,
      input.now,
    );
    const updated = await this.repo().findByIdForRecipient(
      input.id,
      input.recipientAccountId,
      input.recipientIsAdmin,
    );
    return toPublicNotification(updated!);
  }

  async markUnread(input: { id: number; recipientAccountId: number; recipientIsAdmin: boolean }) {
    const row = await this.repo().findByIdForRecipient(
      input.id,
      input.recipientAccountId,
      input.recipientIsAdmin,
    );
    this.assertRecipient(row, input.recipientAccountId);
    await this.repo().markUnread(input.id, input.recipientAccountId, input.recipientIsAdmin);
    const updated = await this.repo().findByIdForRecipient(
      input.id,
      input.recipientAccountId,
      input.recipientIsAdmin,
    );
    return toPublicNotification(updated!);
  }

  async readAll(input: { recipientAccountId: number; recipientIsAdmin: boolean; now: string }) {
    const updated = await this.repo().readAll(
      input.recipientAccountId,
      input.recipientIsAdmin,
      input.now,
    );
    return { updated };
  }

  async resolve(input: { id: number; now: string; reason?: string }) {
    const row = await this.repo().findById(input.id);
    if (!row) {
      throw new AppError('NOT_FOUND', '找不到这条通知。请刷新通知列表后再试。');
    }
    if (row.entity_type !== 'system' && row.entity_id === null) {
      throw new AppError(
        'NOTIFICATION_ENTITY_INVALID',
        '这条通知关联的对象已经不在了，请刷新通知列表',
      );
    }
    const resolved = await this.repo().resolveById(input.id, input.now);
    if (!resolved) {
      const current = await this.repo().findById(input.id);
      if (!current) {
        throw new AppError('NOT_FOUND', '找不到这条通知。请刷新通知列表后再试。');
      }
      return toPublicNotification(current);
    }
    const updated = await this.repo().findById(input.id);
    return toPublicNotification(updated!);
  }

  /** Internal/cron helper: resolve by dedup key without recipient access check. */
  async resolveByDedupKey(input: {
    recipientAccountId: number;
    dedupKey: string;
    now: string;
  }): Promise<boolean> {
    return this.repo().resolveByDedupKey(input.recipientAccountId, input.dedupKey, input.now);
  }

  /** Internal/cron helper: create notification with dedup. */
  async createIfAbsent(input: {
    recipientAccountId: number;
    type: NotificationType;
    title: string;
    message: string;
    entityType: NotificationEntityType;
    entityId: number | null;
    dedupKey: string;
    remindAt: string;
    now: string;
  }): Promise<boolean> {
    return this.repo().create({
      recipientAccountId: input.recipientAccountId,
      type: input.type,
      title: input.title,
      message: input.message,
      entityType: input.entityType,
      entityId: input.entityId,
      dedupKey: input.dedupKey,
      remindAt: input.remindAt,
      createdAt: input.now,
    });
  }
}
