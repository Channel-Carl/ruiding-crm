import { Hono } from 'hono';
import { timelineQuerySchema, type TimelineRootType } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { AppError } from '../../lib/errors';
import { success } from '../../lib/envelope';
import { parseQuery } from '../../lib/parse-query';
import { requireAuth, loadContractFieldAccess } from '../../middleware/session';
import { TimelineService } from './timeline.service';

export const timelineRoutes = new Hono<AppBindings>();

const TIMELINE_MODULE: Record<TimelineRootType, string | string[]> = {
  organization_unit: 'customer_map',
  contact: 'customer_map',
  opportunity: ['opportunity', 'research'],
  contract: 'contract',
  asset: 'asset',
  service_case: 'service',
};

async function assertTimelineModuleAccess(
  db: D1Database,
  account: { id: number; isAdmin: number },
  entityType: TimelineRootType,
): Promise<void> {
  if (account.isAdmin === 1) return;
  const modules = TIMELINE_MODULE[entityType];
  const names = Array.isArray(modules) ? modules : [modules];
  const placeholders = names.map(() => '?').join(', ');
  const row = await db
    .prepare(
      `SELECT MAX(can_view) AS can_view FROM account_permission
       WHERE account_id = ? AND module IN (${placeholders})`,
    )
    .bind(account.id, ...names)
    .first<{ can_view: number | null }>();
  if (row?.can_view !== 1) {
    throw new AppError('FORBIDDEN', '没有权限做这件事。请联系管理员开通对应功能后再试。');
  }
}

timelineRoutes.get('/timeline', requireAuth, async (c) => {
  const query = parseQuery(timelineQuerySchema, {
    entityType: c.req.query('entityType'),
    entityId: c.req.query('entityId'),
    cursor: c.req.query('cursor') || undefined,
    eventType: c.req.query('eventType') || undefined,
    limit: c.req.query('limit'),
    includeSubtree: c.req.query('includeSubtree') || undefined,
  });
  const account = c.get('account');
  if (!account) {
    throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
  }
  await assertTimelineModuleAccess(c.env.DB, account, query.entityType);
  const access = await loadContractFieldAccess(c.env.DB, account);
  const data = await new TimelineService(c.env.DB).events({
    entityType: query.entityType,
    entityId: query.entityId,
    cursor: query.cursor,
    eventType: query.eventType,
    limit: query.limit ?? 30,
    includeSubtree:
      query.includeSubtree ?? (query.entityType === 'organization_unit' ? true : undefined),
    accountId: account.id,
    isAdmin: account.isAdmin === 1,
    canViewContractAmount: access.amount,
  });
  return c.json(success(data, c.get('requestId')));
});
