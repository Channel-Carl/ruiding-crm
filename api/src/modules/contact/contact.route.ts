import { Hono } from 'hono';
import {
  createContactRequestSchema,
  createAffiliationRequestSchema,
  endAffiliationRequestSchema,
  mergeContactRequestSchema,
  patchAffiliationRequestSchema,
  patchContactRequestSchema,
  putContactTopicsRequestSchema,
  rowVersionRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { queryFlag, queryInt } from '../../lib/query';
import { requireAdmin, requireAuth, requireModule } from '../../middleware/session';
import { ContactService } from './contact.service';

export const contactRoutes = new Hono<AppBindings>();
const view = requireModule('customer_map', 'view');
const edit = requireModule('customer_map', 'edit');
const archive = requireModule('customer_map', 'archive');

function parseCursor(raw: string | undefined): { cursorName?: string; cursorId?: number } {
  if (!raw) return {};
  const [name, id] = raw.split('\t');
  const cursorId = Number(id);
  if (!name || !Number.isFinite(cursorId)) return {};
  return { cursorName: name, cursorId };
}

contactRoutes.get('/contacts/duplicate-candidates', requireAuth, view, async (c) => {
  const data = await new ContactService(c.env.DB).duplicateCandidates({
    phone: c.req.query('phone') || undefined,
    email: c.req.query('email') || undefined,
    wechat: c.req.query('wechat') || undefined,
  });
  return c.json(success(data, c.get('requestId')));
});

contactRoutes.get('/contacts/stats', requireAuth, view, async (c) => {
  const data = await new ContactService(c.env.DB).stats(nowUtc());
  return c.json(success(data, c.get('requestId')));
});

contactRoutes.get('/contacts', requireAuth, view, async (c) => {
  const pageRaw = c.req.query('page');
  const pageSizeRaw = c.req.query('pageSize');
  const data = await new ContactService(c.env.DB).list({
    q: c.req.query('q')?.trim() || undefined,
    organizationUnitId: c.req.query('organizationUnitId')
      ? Number(c.req.query('organizationUnitId'))
      : undefined,
    includeDescendants: queryFlag(c.req.query('includeDescendants')),
    title: c.req.query('title') || undefined,
    topicId: c.req.query('topicId') ? Number(c.req.query('topicId')) : undefined,
    ownerAccountId: c.req.query('ownerAccountId')
      ? Number(c.req.query('ownerAccountId'))
      : undefined,
    includeArchived: queryFlag(c.req.query('includeArchived')),
    ...parseCursor(c.req.query('cursor')),
    page: pageRaw ? Math.max(1, Number(pageRaw) || 1) : undefined,
    pageSize: pageSizeRaw ? queryInt(pageSizeRaw, 20, 1, 100) : undefined,
    limit: queryInt(c.req.query('limit'), 20, 1, 100),
  });
  return c.json(success(data, c.get('requestId')));
});

contactRoutes.get('/contacts/:id', requireAuth, view, async (c) => {
  const data = await new ContactService(c.env.DB).get(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});

contactRoutes.post('/contacts', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createContactRequestSchema);
  const created = await new ContactService(c.env.DB).create({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

contactRoutes.patch('/contacts/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, patchContactRequestSchema);
  const updated = await new ContactService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

contactRoutes.post('/contacts/:id/archive', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, rowVersionRequestSchema);
  const updated = await new ContactService(c.env.DB).setArchived({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    restore: false,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

contactRoutes.post('/contacts/:id/restore', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, rowVersionRequestSchema);
  const updated = await new ContactService(c.env.DB).setArchived({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    restore: true,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

contactRoutes.post('/contacts/:id/affiliations', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createAffiliationRequestSchema);
  const updated = await new ContactService(c.env.DB).addAffiliation({
    actor,
    contactId: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')), 201);
});

contactRoutes.patch('/contacts/:id/affiliations/:affiliationId', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, patchAffiliationRequestSchema);
  const updated = await new ContactService(c.env.DB).patchAffiliation({
    actor,
    contactId: Number(c.req.param('id')),
    affiliationId: Number(c.req.param('affiliationId')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

contactRoutes.post(
  '/contacts/:id/affiliations/:affiliationId/end',
  requireAuth,
  edit,
  async (c) => {
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, endAffiliationRequestSchema);
    const updated = await new ContactService(c.env.DB).endAffiliation({
      actor,
      contactId: Number(c.req.param('id')),
      affiliationId: Number(c.req.param('affiliationId')),
      endDate: body.endDate,
      now: nowUtc(),
      requestId: c.get('requestId'),
      ipHash: await requestIpHash(c.req.raw, c.env),
    });
    return c.json(success(updated, c.get('requestId')));
  },
);

contactRoutes.put('/contacts/:id/topics', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, putContactTopicsRequestSchema);
  const updated = await new ContactService(c.env.DB).replaceTopics({
    actor,
    id: Number(c.req.param('id')),
    topicIds: body.topicIds,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

contactRoutes.get('/contacts/:id/merge-preview', requireAuth, requireAdmin, async (c) => {
  const data = await new ContactService(c.env.DB).mergePreview(
    Number(c.req.param('id')),
    Number(c.req.query('targetId')),
  );
  return c.json(success(data, c.get('requestId')));
});

contactRoutes.post('/contacts/:id/merge', requireAuth, requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, mergeContactRequestSchema);
  const updated = await new ContactService(c.env.DB).merge({
    actor,
    sourceId: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});
