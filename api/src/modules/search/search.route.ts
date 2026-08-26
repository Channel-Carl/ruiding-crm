import { Hono } from 'hono';
import { globalSearchQuerySchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { requireAuth } from '../../middleware/session';
import { loadActor } from '../../lib/actor';
import { GlobalSearchService } from './search.service';

export const searchRoutes = new Hono<AppBindings>();

searchRoutes.get('/search', requireAuth, async (c) => {
  const query = globalSearchQuerySchema.parse({ q: c.req.query('q') ?? '' });
  if (!query.q || !query.q.trim()) {
    // Empty queries return an empty list instead of scanning the tables.
    return c.json(success({ items: [] }, c.get('requestId')));
  }
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const data = await new GlobalSearchService(c.env.DB).search(actor, query.q);
  return c.json(success({ items: data }, c.get('requestId')));
});
