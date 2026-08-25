import { Hono } from 'hono';
import {
  dashboardDistributionQuerySchema,
  dashboardForecastQuerySchema,
  dashboardQuerySchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { nowUtc } from '../../lib/constants';
import { loadActor } from '../../lib/actor';
import { requireAuth, requireModule } from '../../middleware/session';
import { DashboardService, resolveDashboardAsOf } from './dashboard.service';

export const dashboardRoutes = new Hono<AppBindings>();
const view = requireModule('dashboard', 'view');

function baseQuery(c: { req: { query: (key: string) => string | undefined } }) {
  return dashboardQuerySchema.parse({
    asOf: c.req.query('asOf') || undefined,
  });
}

dashboardRoutes.get('/dashboard/summary', requireAuth, view, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const nowIso = nowUtc();
  const asOf = resolveDashboardAsOf(baseQuery(c).asOf, actor.is_admin === 1, nowIso);
  const data = await new DashboardService(c.env.DB).summary(
    actor,
    asOf,
    nowIso,
    c.get('requestId'),
  );
  return c.json(success(data, c.get('requestId')));
});

dashboardRoutes.get('/dashboard/pipeline', requireAuth, view, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const nowIso = nowUtc();
  const asOf = resolveDashboardAsOf(baseQuery(c).asOf, actor.is_admin === 1, nowIso);
  const data = await new DashboardService(c.env.DB).pipeline(
    actor,
    asOf,
    nowIso,
    c.get('requestId'),
  );
  return c.json(success(data, c.get('requestId')));
});

dashboardRoutes.get('/dashboard/forecast', requireAuth, view, async (c) => {
  const query = dashboardForecastQuerySchema.parse({
    asOf: c.req.query('asOf') || undefined,
    months: c.req.query('months'),
  });
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const nowIso = nowUtc();
  const asOf = resolveDashboardAsOf(query.asOf, actor.is_admin === 1, nowIso);
  const data = await new DashboardService(c.env.DB).forecast(
    actor,
    asOf,
    nowIso,
    query.months ?? 6,
    c.get('requestId'),
  );
  return c.json(success(data, c.get('requestId')));
});

dashboardRoutes.get('/dashboard/coverage', requireAuth, view, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const nowIso = nowUtc();
  const asOf = resolveDashboardAsOf(baseQuery(c).asOf, actor.is_admin === 1, nowIso);
  const data = await new DashboardService(c.env.DB).coverage(
    actor,
    asOf,
    nowIso,
    c.get('requestId'),
  );
  return c.json(success(data, c.get('requestId')));
});

dashboardRoutes.get('/dashboard/distribution', requireAuth, view, async (c) => {
  const query = dashboardDistributionQuerySchema.parse({
    asOf: c.req.query('asOf') || undefined,
    dimension: c.req.query('dimension') || undefined,
  });
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const nowIso = nowUtc();
  const asOf = resolveDashboardAsOf(query.asOf, actor.is_admin === 1, nowIso);
  const data = await new DashboardService(c.env.DB).distribution(
    actor,
    asOf,
    nowIso,
    query.dimension ?? 'product',
    c.get('requestId'),
  );
  return c.json(success(data, c.get('requestId')));
});

dashboardRoutes.get('/dashboard/finance', requireAuth, view, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const nowIso = nowUtc();
  const asOf = resolveDashboardAsOf(baseQuery(c).asOf, actor.is_admin === 1, nowIso);
  const data = await new DashboardService(c.env.DB).finance(
    actor,
    asOf,
    nowIso,
    c.get('requestId'),
  );
  return c.json(success(data, c.get('requestId')));
});

dashboardRoutes.get('/dashboard/service', requireAuth, view, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const nowIso = nowUtc();
  const asOf = resolveDashboardAsOf(baseQuery(c).asOf, actor.is_admin === 1, nowIso);
  const data = await new DashboardService(c.env.DB).service(
    actor,
    asOf,
    nowIso,
    c.get('requestId'),
  );
  return c.json(success(data, c.get('requestId')));
});

dashboardRoutes.get('/dashboard/my-work', requireAuth, view, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const nowIso = nowUtc();
  const asOf = resolveDashboardAsOf(baseQuery(c).asOf, actor.is_admin === 1, nowIso);
  const data = await new DashboardService(c.env.DB).myWork(
    actor,
    asOf,
    nowIso,
    c.get('requestId'),
  );
  return c.json(success(data, c.get('requestId')));
});
