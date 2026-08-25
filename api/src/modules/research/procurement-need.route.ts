import { Hono } from 'hono';
import {
  archiveProcurementNeedRequestSchema,
  cancelNeedRequestSchema,
  createProcurementNeedRequestSchema,
  fulfillNeedRequestSchema,
  patchProcurementNeedRequestSchema,
  procurementNeedListQuerySchema,
  putNeedTopicsRequestSchema,
  reopenNeedRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { requireAuth, requireModule } from '../../middleware/session';
import { ProcurementNeedService } from './procurement-need.service';

export const procurementNeedRoutes = new Hono<AppBindings>();
const view = requireModule('research', 'view');
const edit = requireModule('research', 'edit');
const archive = requireModule('research', 'archive');

procurementNeedRoutes.get('/procurement-needs', requireAuth, view, async (c) => {
  const query = procurementNeedListQuerySchema.parse({
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    organizationUnitId: c.req.query('organizationUnitId'),
    ownerAccountId: c.req.query('ownerAccountId'),
    status: c.req.query('status') || undefined,
    topicId: c.req.query('topicId'),
    budgetStatus: c.req.query('budgetStatus') || undefined,
    procurementMethod: c.req.query('procurementMethod') || undefined,
    purchaseDateFrom: c.req.query('purchaseDateFrom') || undefined,
    purchaseDateTo: c.req.query('purchaseDateTo') || undefined,
    archived: (c.req.query('archived') || undefined) as 'true' | 'false' | undefined,
  });
  const data = await new ProcurementNeedService(c.env.DB).list({
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    sort: c.req.query('sort') || undefined,
  });
  return c.json(success(data, c.get('requestId')));
});

procurementNeedRoutes.get('/procurement-needs/:id', requireAuth, view, async (c) => {
  const data = await new ProcurementNeedService(c.env.DB).get(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});

procurementNeedRoutes.post('/procurement-needs', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, createProcurementNeedRequestSchema);
  const created = await new ProcurementNeedService(c.env.DB).create({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

procurementNeedRoutes.patch('/procurement-needs/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, patchProcurementNeedRequestSchema);
  const updated = await new ProcurementNeedService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(updated, c.get('requestId')));
});

procurementNeedRoutes.post('/procurement-needs/:id/fulfill', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, fulfillNeedRequestSchema);
  const updated = await new ProcurementNeedService(c.env.DB).fulfill({
    actor,
    id: Number(c.req.param('id')),
    fulfillmentResult: body.fulfillmentResult,
    fulfilledDate: body.fulfilledDate,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(updated, c.get('requestId')));
});

procurementNeedRoutes.post('/procurement-needs/:id/reopen', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, reopenNeedRequestSchema);
  const updated = await new ProcurementNeedService(c.env.DB).reopen({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(updated, c.get('requestId')));
});

procurementNeedRoutes.post('/procurement-needs/:id/cancel', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, cancelNeedRequestSchema);
  const updated = await new ProcurementNeedService(c.env.DB).cancel({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(updated, c.get('requestId')));
});

procurementNeedRoutes.put('/procurement-needs/:id/topics', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, putNeedTopicsRequestSchema);
  const updated = await new ProcurementNeedService(c.env.DB).replaceTopics({
    actor,
    id: Number(c.req.param('id')),
    topicIds: body.topicIds,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(updated, c.get('requestId')));
});

procurementNeedRoutes.post('/procurement-needs/:id/archive', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, archiveProcurementNeedRequestSchema);
  const updated = await new ProcurementNeedService(c.env.DB).archive({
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

procurementNeedRoutes.post('/procurement-needs/:id/restore', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, archiveProcurementNeedRequestSchema);
  const updated = await new ProcurementNeedService(c.env.DB).archive({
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
