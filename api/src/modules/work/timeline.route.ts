import { Hono } from 'hono';
import { timelineQuerySchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { requireAuth, requireModule } from '../../middleware/session';
import { TimelineService } from './timeline.service';

export const timelineRoutes = new Hono<AppBindings>();

timelineRoutes.get('/timeline', requireAuth, requireModule('work', 'view'), async (c) => {
  const query = timelineQuerySchema.parse({
    entityType: c.req.query('entityType'),
    entityId: c.req.query('entityId'),
    cursor: c.req.query('cursor') || undefined,
    eventType: c.req.query('eventType') || undefined,
    limit: c.req.query('limit'),
    includeSubtree: c.req.query('includeSubtree') || undefined,
  });
  const account = c.get('account');
  const data = await new TimelineService(c.env.DB).events({
    entityType: query.entityType,
    entityId: query.entityId,
    cursor: query.cursor,
    eventType: query.eventType,
    limit: query.limit ?? 30,
    includeSubtree:
      query.includeSubtree ?? (query.entityType === 'organization_unit' ? true : undefined),
    accountId: account?.id,
    isAdmin: account?.isAdmin === 1,
  });
  return c.json(success(data, c.get('requestId')));
});
