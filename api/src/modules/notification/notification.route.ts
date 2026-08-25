import { Hono } from 'hono';
import { notificationListQuerySchema, resolveNotificationRequestSchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { nowUtc } from '../../lib/constants';
import { requireAuth, requireModule } from '../../middleware/session';
import { NotificationService } from './notification.service';

export const notificationRoutes = new Hono<AppBindings>();

notificationRoutes.use('/notifications/*', requireAuth);

notificationRoutes.get('/notifications', async (c) => {
  const query = notificationListQuerySchema.parse({
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    unreadOnly: (c.req.query('unreadOnly') || undefined) as 'true' | 'false' | undefined,
    resolvedOnly: (c.req.query('resolvedOnly') || undefined) as 'true' | 'false' | undefined,
    type: c.req.query('type') || undefined,
  });
  const accountId = c.get('account')!.id;
  const data = await new NotificationService(c.env.DB).list({
    recipientAccountId: accountId,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    unreadOnly: query.unreadOnly,
    resolvedOnly: query.resolvedOnly,
    type: query.type,
  });
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.get('/notifications/unread-count', async (c) => {
  const accountId = c.get('account')!.id;
  const data = await new NotificationService(c.env.DB).unreadCount(accountId);
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.post('/notifications/:id/read', async (c) => {
  const accountId = c.get('account')!.id;
  const data = await new NotificationService(c.env.DB).markRead({
    id: Number(c.req.param('id')),
    recipientAccountId: accountId,
    now: nowUtc(),
  });
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.post('/notifications/read-all', async (c) => {
  const accountId = c.get('account')!.id;
  const data = await new NotificationService(c.env.DB).readAll({
    recipientAccountId: accountId,
    now: nowUtc(),
  });
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.post('/notifications/:id/unread', async (c) => {
  const accountId = c.get('account')!.id;
  const data = await new NotificationService(c.env.DB).markUnread({
    id: Number(c.req.param('id')),
    recipientAccountId: accountId,
  });
  return c.json(success(data, c.get('requestId')));
});

notificationRoutes.post(
  '/notifications/:id/resolve',
  requireModule('system', 'view'),
  async (c) => {
    const body = await parseJson(c.req.raw, resolveNotificationRequestSchema);
    const data = await new NotificationService(c.env.DB).resolve({
      id: Number(c.req.param('id')),
      now: nowUtc(),
      reason: body.reason,
    });
    return c.json(success(data, c.get('requestId')));
  },
);
