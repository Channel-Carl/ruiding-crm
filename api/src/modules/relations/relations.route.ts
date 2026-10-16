import { Hono } from 'hono';
import { relationQuerySchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { requireAuth } from '../../middleware/session';
import { parseQuery } from '../../lib/parse-query';
import { success } from '../../lib/envelope';
import { RelationsService } from './relations.service';

export const relationsRoutes = new Hono<AppBindings>();
relationsRoutes.get('/relations', requireAuth, async (c) => {
  const query = parseQuery(relationQuerySchema, c.req.query());
  const actor = c.get('account')!;
  const data = await new RelationsService(c.env.DB).graph(query, actor);
  return c.json(success(data, c.get('requestId')));
});
