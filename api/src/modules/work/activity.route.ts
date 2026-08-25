import { Hono } from 'hono';
import {
  activityListQuerySchema,
  archiveActivityRequestSchema,
  createActivityRequestSchema,
  patchActivityRequestSchema,
  restoreActivityRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { requireAuth, requireModule } from '../../middleware/session';
import { ActivityService } from './activity.service';

export const activityRoutes = new Hono<AppBindings>();
const view = requireModule('work', 'view');
const edit = requireModule('work', 'edit');
const archivePerm = requireModule('work', 'archive');

activityRoutes.get('/activities', requireAuth, view, async (c) => {
  const query = activityListQuerySchema.parse({
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    organizationUnitId: c.req.query('organizationUnitId'),
    contactId: c.req.query('contactId'),
    researchProjectId: c.req.query('researchProjectId'),
    procurementNeedId: c.req.query('procurementNeedId'),
    opportunityId: c.req.query('opportunityId'),
    createdByAccountId: c.req.query('createdByAccountId'),
    type: c.req.query('type') || undefined,
    meaningfulOnly: (c.req.query('meaningfulOnly') || undefined) as 'true' | 'false' | undefined,
    occurredFrom: c.req.query('occurredFrom') || undefined,
    occurredTo: c.req.query('occurredTo') || undefined,
    archived: (c.req.query('archived') || undefined) as 'true' | 'false' | undefined,
  });
  const data = await new ActivityService(c.env.DB).listActivities({
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    sort: c.req.query('sort') || undefined,
  });
  return c.json(success(data, c.get('requestId')));
});

activityRoutes.post('/activities', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, createActivityRequestSchema);
  const created = await new ActivityService(c.env.DB).createActivity({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

activityRoutes.get('/activities/:id', requireAuth, view, async (c) => {
  const data = await new ActivityService(c.env.DB).getActivity(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});

activityRoutes.patch('/activities/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, patchActivityRequestSchema);
  const updated = await new ActivityService(c.env.DB).patchActivity({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(updated, c.get('requestId')));
});

activityRoutes.post('/activities/:id/archive', requireAuth, archivePerm, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, archiveActivityRequestSchema);
  const updated = await new ActivityService(c.env.DB).archiveActivity({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    restore: false,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(updated, c.get('requestId')));
});

activityRoutes.post('/activities/:id/restore', requireAuth, archivePerm, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, restoreActivityRequestSchema);
  const updated = await new ActivityService(c.env.DB).archiveActivity({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    restore: true,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(updated, c.get('requestId')));
});
