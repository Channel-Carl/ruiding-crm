import { Hono } from 'hono';
import { dataQualityIssuesQuerySchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { nowUtc } from '../../lib/constants';
import { loadActor } from '../../lib/actor';
import { requireAuth } from '../../middleware/session';
import { DataQualityService } from './data-quality.service';

export const dataQualityRoutes = new Hono<AppBindings>();

dataQualityRoutes.get('/data-quality/summary', requireAuth, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const nowIso = nowUtc();
  const data = await new DataQualityService(c.env.DB).summary(actor, nowIso);
  return c.json(success(data, c.get('requestId')));
});

dataQualityRoutes.get('/data-quality/issues', requireAuth, async (c) => {
  const query = dataQualityIssuesQuerySchema.parse({
    category: c.req.query('category') || undefined,
    severity: c.req.query('severity') || undefined,
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
  });
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const nowIso = nowUtc();
  const data = await new DataQualityService(c.env.DB).issues(actor, query, nowIso);
  return c.json(success(data, c.get('requestId')));
});

dataQualityRoutes.get('/data-quality/issues/:issueKey/context', requireAuth, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const nowIso = nowUtc();
  const data = await new DataQualityService(c.env.DB).context(actor, c.req.param('issueKey'), nowIso);
  return c.json(success(data, c.get('requestId')));
});
