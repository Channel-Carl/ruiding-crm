import { Hono } from 'hono';
import {
  archiveResearchProjectRequestSchema,
  createResearchProjectRequestSchema,
  patchResearchProjectRequestSchema,
  putProjectTopicsRequestSchema,
  researchProjectListQuerySchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { requireAuth, requireModule } from '../../middleware/session';
import { ResearchProjectService } from './research-project.service';

export const researchProjectRoutes = new Hono<AppBindings>();
const view = requireModule('research', 'view');
const edit = requireModule('research', 'edit');
const archive = requireModule('research', 'archive');

researchProjectRoutes.get('/research-projects', requireAuth, view, async (c) => {
  const query = researchProjectListQuerySchema.parse({
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    organizationUnitId: c.req.query('organizationUnitId'),
    ownerAccountId: c.req.query('ownerAccountId'),
    status: c.req.query('status') || undefined,
    topicId: c.req.query('topicId'),
    archived: (c.req.query('archived') || undefined) as 'true' | 'false' | undefined,
  });
  const data = await new ResearchProjectService(c.env.DB).list({
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    sort: c.req.query('sort') || undefined,
  });
  return c.json(success(data, c.get('requestId')));
});

researchProjectRoutes.get('/research-projects/:id', requireAuth, view, async (c) => {
  const data = await new ResearchProjectService(c.env.DB).get(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});

researchProjectRoutes.post('/research-projects', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, createResearchProjectRequestSchema);
  const created = await new ResearchProjectService(c.env.DB).create({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

researchProjectRoutes.patch('/research-projects/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, patchResearchProjectRequestSchema);
  const updated = await new ResearchProjectService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env.IP_HASH_PEPPER),
  });
  return c.json(success(updated, c.get('requestId')));
});

researchProjectRoutes.put('/research-projects/:id/topics', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, putProjectTopicsRequestSchema);
  const updated = await new ResearchProjectService(c.env.DB).replaceTopics({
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

researchProjectRoutes.post('/research-projects/:id/archive', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, archiveResearchProjectRequestSchema);
  const updated = await new ResearchProjectService(c.env.DB).archive({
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

researchProjectRoutes.post('/research-projects/:id/restore', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, archiveResearchProjectRequestSchema);
  const updated = await new ResearchProjectService(c.env.DB).archive({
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
