import { requestIpHash } from '../../lib/actor';
import { Hono } from 'hono';
import {
  notificationBatchReadRequestSchema,
  notificationListQuerySchema,
  resolveNotificationRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { nowUtc } from '../../lib/constants';
import { requireAuth, requireModule } from '../../middleware/session';
import { NotificationService } from './notification.service';

export const notificationRoutes = new Hono<AppBindings>();

notificationRoutes.use('/notifications/*', requireAuth);

notificationRoutes.get('/notifications', async (c) => {
  const query = parseQuery(notificationListQuerySchema, {
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    status: (c.req.query('status') || undefined) as
      'all' | 'unread' | 'read' | 'resolved' | undefined,
    unreadOnly: (c.req.query('unreadOnly') || undefined) as 'true' | 'false' | undefined,
    resolvedOnly: (c.req.query('resolvedOnly') || undefined) as 'true' | 'false' | undefined,
    type: c.req.query('type') || undefined,
    q: c.req.query('q') || undefined,
    category: c.req.query('category') || undefined,
  });
  const account = c.get('account')!;
  const data = await new NotificationService(c.env.DB).list({
    recipientAccountId: account.id,
    recipientIsAdmin: account.isAdmin === 1,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    status: query.status,
    unreadOnly: query.unreadOnly,
    resolvedOnly: query.resolvedOnly,
    type: query.type,
    q: query.q,
    category: query.category,
  });
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.get('/notifications/stats', async (c) => {
  const account = c.get('account')!;
  const data = await new NotificationService(c.env.DB).stats(account.id, account.isAdmin === 1);
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.post('/notifications/batch-read', async (c) => {
  const body = await parseJson(c.req.raw, notificationBatchReadRequestSchema);
  const account = c.get('account')!;
  const data = await new NotificationService(c.env.DB, {
    accountId: c.get('account')!.id,
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
    createdAt: nowUtc(),
  }).batchMarkRead({
    ids: body.ids,
    recipientAccountId: account.id,
    recipientIsAdmin: account.isAdmin === 1,
    now: nowUtc(),
  });
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.post('/notifications/batch-unread', async (c) => {
  const body = await parseJson(c.req.raw, notificationBatchReadRequestSchema);
  const account = c.get('account')!;
  const data = await new NotificationService(c.env.DB, {
    accountId: c.get('account')!.id,
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
    createdAt: nowUtc(),
  }).batchMarkUnread({
    ids: body.ids,
    recipientAccountId: account.id,
    recipientIsAdmin: account.isAdmin === 1,
  });
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.get('/notifications/unread-count', async (c) => {
  const account = c.get('account')!;
  const data = await new NotificationService(c.env.DB).unreadCount(
    account.id,
    account.isAdmin === 1,
  );
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.post('/notifications/:id/read', async (c) => {
  const account = c.get('account')!;
  const data = await new NotificationService(c.env.DB, {
    accountId: c.get('account')!.id,
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
    createdAt: nowUtc(),
  }).markRead({
    id: Number(c.req.param('id')),
    recipientAccountId: account.id,
    recipientIsAdmin: account.isAdmin === 1,
    now: nowUtc(),
  });
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.post('/notifications/read-all', async (c) => {
  const account = c.get('account')!;
  const data = await new NotificationService(c.env.DB, {
    accountId: c.get('account')!.id,
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
    createdAt: nowUtc(),
  }).readAll({
    recipientAccountId: account.id,
    recipientIsAdmin: account.isAdmin === 1,
    now: nowUtc(),
  });
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.post('/notifications/:id/unread', async (c) => {
  const account = c.get('account')!;
  const data = await new NotificationService(c.env.DB, {
    accountId: c.get('account')!.id,
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
    createdAt: nowUtc(),
  }).markUnread({
    id: Number(c.req.param('id')),
    recipientAccountId: account.id,
    recipientIsAdmin: account.isAdmin === 1,
  });
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.post(
  '/notifications/:id/resolve',
  requireModule('system', 'edit'),
  async (c) => {
    const body = await parseJson(c.req.raw, resolveNotificationRequestSchema);
    const data = await new NotificationService(c.env.DB, {
      accountId: c.get('account')!.id,
      requestId: c.get('requestId'),
      ipHash: await requestIpHash(c.req.raw, c.env),
      createdAt: nowUtc(),
    }).resolve({
      id: Number(c.req.param('id')),
      now: nowUtc(),
      reason: body.reason,
    });
    return c.json(success(data, c.get('requestId')));
  },
);
