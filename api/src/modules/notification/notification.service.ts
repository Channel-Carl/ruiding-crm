import type { AuditSource } from '../../db/transaction/audit-and-settings';
import type { NotificationEntityType, NotificationType } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import {
  NotificationRepository,
  type NotificationRow,
} from '../../db/repositories/notification.repository';

export function toPublicNotification(
  row: NotificationRow,
  context?: {
    organizationId?: number | null;
    organizationName?: string | null;
    contactId?: number | null;
    contactName?: string | null;
  },
) {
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
    organizationId: context?.organizationId ?? null,
    organizationName: context?.organizationName ?? null,
    contactId: context?.contactId ?? null,
    contactName: context?.contactName ?? null,
  };
}

export class NotificationService {
  constructor(
    private readonly db: D1Database,
    private readonly source?: AuditSource,
  ) {}

  private repo(): NotificationRepository {
    return new NotificationRepository(this.db, this.source);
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

  private async attachNotificationContext(rows: NotificationRow[]): Promise<
    Map<
      string,
      {
        organizationId: number | null;
        organizationName: string | null;
        contactId: number | null;
        contactName: string | null;
      }
    >
  > {
    const contextMap = new Map<
      string,
      {
        organizationId: number | null;
        organizationName: string | null;
        contactId: number | null;
        contactName: string | null;
      }
    >();

    if (rows.length === 0) return contextMap;

    const assetIds = [
      ...new Set(
        rows
          .filter((r) => r.entity_type === 'asset' && r.entity_id != null)
          .map((r) => r.entity_id as number),
      ),
    ];
    const installmentIds = [
      ...new Set(
        rows
          .filter((r) => r.entity_type === 'payment_installment' && r.entity_id != null)
          .map((r) => r.entity_id as number),
      ),
    ];
    const taskIds = [
      ...new Set(
        rows
          .filter((r) => r.entity_type === 'task' && r.entity_id != null)
          .map((r) => r.entity_id as number),
      ),
    ];
    const oppIds = [
      ...new Set(
        rows
          .filter((r) => r.entity_type === 'opportunity' && r.entity_id != null)
          .map((r) => r.entity_id as number),
      ),
    ];
    const serviceCaseIds = [
      ...new Set(
        rows
          .filter((r) => r.entity_type === 'service_case' && r.entity_id != null)
          .map((r) => r.entity_id as number),
      ),
    ];

    const queries: Promise<void>[] = [];

    if (assetIds.length > 0) {
      queries.push(
        (async () => {
          const placeholders = assetIds.map(() => '?').join(',');
          const res = await this.db
            .prepare(
              `SELECT a.id,
                    COALESCE(a.installed_organization_unit_id, a.owner_organization_unit_id) AS organization_unit_id,
                    ou.name AS organization_name,
                    a.custodian_contact_id AS contact_id,
                    c.name AS contact_name
             FROM asset a
             LEFT JOIN organization_unit ou ON ou.id = COALESCE(a.installed_organization_unit_id, a.owner_organization_unit_id)
             LEFT JOIN contact c ON c.id = a.custodian_contact_id
             WHERE a.id IN (${placeholders})`,
            )
            .bind(...assetIds)
            .all<{
              id: number;
              organization_unit_id: number | null;
              organization_name: string | null;
              contact_id: number | null;
              contact_name: string | null;
            }>();
          for (const item of res.results) {
            contextMap.set(`asset:${item.id}`, {
              organizationId: item.organization_unit_id,
              organizationName: item.organization_name,
              contactId: item.contact_id,
              contactName: item.contact_name,
            });
          }
        })(),
      );
    }

    if (installmentIds.length > 0) {
      queries.push(
        (async () => {
          const placeholders = installmentIds.map(() => '?').join(',');
          const res = await this.db
            .prepare(
              `SELECT pi.id,
                    (SELECT organization_unit_id FROM contract_party WHERE contract_id = c.id AND role = 'buyer' LIMIT 1) AS buyer_org_id,
                    (SELECT name_snapshot FROM contract_party WHERE contract_id = c.id AND role = 'buyer' LIMIT 1) AS buyer_org_name,
                    (SELECT contact_snapshot FROM contract_party WHERE contract_id = c.id AND role = 'buyer' LIMIT 1) AS buyer_contact_name,
                    (SELECT organization_unit_id FROM contract_party WHERE contract_id = c.id AND role = 'end_user' LIMIT 1) AS end_org_id,
                    (SELECT name_snapshot FROM contract_party WHERE contract_id = c.id AND role = 'end_user' LIMIT 1) AS end_org_name,
                    (SELECT contact_snapshot FROM contract_party WHERE contract_id = c.id AND role = 'end_user' LIMIT 1) AS end_contact_name
             FROM payment_installment pi
             JOIN contract c ON c.id = pi.contract_id
             WHERE pi.id IN (${placeholders})`,
            )
            .bind(...installmentIds)
            .all<{
              id: number;
              buyer_org_id: number | null;
              buyer_org_name: string | null;
              buyer_contact_name: string | null;
              end_org_id: number | null;
              end_org_name: string | null;
              end_contact_name: string | null;
            }>();
          for (const item of res.results) {
            contextMap.set(`payment_installment:${item.id}`, {
              organizationId: item.buyer_org_id ?? item.end_org_id ?? null,
              organizationName: item.buyer_org_name ?? item.end_org_name ?? null,
              contactId: null,
              contactName: item.buyer_contact_name ?? item.end_contact_name ?? null,
            });
          }
        })(),
      );
    }

    if (taskIds.length > 0) {
      queries.push(
        (async () => {
          const placeholders = taskIds.map(() => '?').join(',');
          const res = await this.db
            .prepare(
              `SELECT t.id,
                    t.organization_unit_id,
                    ou.name AS organization_name,
                    t.contact_id,
                    c.name AS contact_name,
                    opp_ou.id AS opp_org_id,
                    opp_ou.name AS opp_org_name,
                    opp_c.id AS opp_contact_id,
                    opp_c.name AS opp_contact_name
             FROM task t
             LEFT JOIN organization_unit ou ON ou.id = t.organization_unit_id
             LEFT JOIN contact c ON c.id = t.contact_id
             LEFT JOIN opportunity opp ON opp.id = t.opportunity_id
             LEFT JOIN organization_unit opp_ou ON opp_ou.id = opp.organization_unit_id
             LEFT JOIN contact opp_c ON opp_c.id = opp.primary_contact_id
             WHERE t.id IN (${placeholders})`,
            )
            .bind(...taskIds)
            .all<{
              id: number;
              organization_unit_id: number | null;
              organization_name: string | null;
              contact_id: number | null;
              contact_name: string | null;
              opp_org_id: number | null;
              opp_org_name: string | null;
              opp_contact_id: number | null;
              opp_contact_name: string | null;
            }>();
          for (const item of res.results) {
            contextMap.set(`task:${item.id}`, {
              organizationId: item.organization_unit_id ?? item.opp_org_id ?? null,
              organizationName: item.organization_name ?? item.opp_org_name ?? null,
              contactId: item.contact_id ?? item.opp_contact_id ?? null,
              contactName: item.contact_name ?? item.opp_contact_name ?? null,
            });
          }
        })(),
      );
    }

    if (oppIds.length > 0) {
      queries.push(
        (async () => {
          const placeholders = oppIds.map(() => '?').join(',');
          const res = await this.db
            .prepare(
              `SELECT o.id,
                    o.organization_unit_id,
                    ou.name AS organization_name,
                    o.primary_contact_id AS contact_id,
                    c.name AS contact_name
             FROM opportunity o
             LEFT JOIN organization_unit ou ON ou.id = o.organization_unit_id
             LEFT JOIN contact c ON c.id = o.primary_contact_id
             WHERE o.id IN (${placeholders})`,
            )
            .bind(...oppIds)
            .all<{
              id: number;
              organization_unit_id: number | null;
              organization_name: string | null;
              contact_id: number | null;
              contact_name: string | null;
            }>();
          for (const item of res.results) {
            contextMap.set(`opportunity:${item.id}`, {
              organizationId: item.organization_unit_id,
              organizationName: item.organization_name,
              contactId: item.contact_id,
              contactName: item.contact_name,
            });
          }
        })(),
      );
    }

    if (serviceCaseIds.length > 0) {
      queries.push(
        (async () => {
          const placeholders = serviceCaseIds.map(() => '?').join(',');
          const res = await this.db
            .prepare(
              `SELECT sc.id,
                    COALESCE(a.installed_organization_unit_id, a.owner_organization_unit_id) AS organization_unit_id,
                    ou.name AS organization_name,
                    sc.reported_by_contact_id AS contact_id,
                    c.name AS contact_name,
                    c_cust.id AS cust_contact_id,
                    c_cust.name AS cust_contact_name
             FROM service_case sc
             LEFT JOIN asset a ON a.id = sc.asset_id
             LEFT JOIN organization_unit ou ON ou.id = COALESCE(a.installed_organization_unit_id, a.owner_organization_unit_id)
             LEFT JOIN contact c ON c.id = sc.reported_by_contact_id
             LEFT JOIN contact c_cust ON c_cust.id = a.custodian_contact_id
             WHERE sc.id IN (${placeholders})`,
            )
            .bind(...serviceCaseIds)
            .all<{
              id: number;
              organization_unit_id: number | null;
              organization_name: string | null;
              contact_id: number | null;
              contact_name: string | null;
              cust_contact_id: number | null;
              cust_contact_name: string | null;
            }>();
          for (const item of res.results) {
            contextMap.set(`service_case:${item.id}`, {
              organizationId: item.organization_unit_id,
              organizationName: item.organization_name,
              contactId: item.contact_id ?? item.cust_contact_id ?? null,
              contactName: item.contact_name ?? item.cust_contact_name ?? null,
            });
          }
        })(),
      );
    }

    await Promise.all(queries);
    return contextMap;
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
    const contextMap = await this.attachNotificationContext(rows);
    return {
      items: rows.map((row) =>
        toPublicNotification(
          row,
          row.entity_id != null ? contextMap.get(`${row.entity_type}:${row.entity_id}`) : undefined,
        ),
      ),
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
    const resolved = await this.repo().resolveById(input.id, input.now, input.reason);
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
