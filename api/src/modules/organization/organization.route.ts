import { Hono } from 'hono';
import {
  archiveOrganizationRequestSchema,
  createAliasRequestSchema,
  createOrganizationRequestSchema,
  mergeOrganizationRequestSchema,
  moveOrganizationRequestSchema,
  patchOrganizationRequestSchema,
  putOrganizationTopicsRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { queryFlag, queryInt } from '../../lib/query';
import { requireAdmin, requireAuth, requireModule } from '../../middleware/session';
import { OrganizationService } from './organization.service';
import { OrganizationOverviewService } from './organization-overview.service';

export const organizationRoutes = new Hono<AppBindings>();
const view = requireModule('customer_map', 'view');
const edit = requireModule('customer_map', 'edit');
const archive = requireModule('customer_map', 'archive');

function parseCursor(raw: string | undefined): { cursorName?: string; cursorId?: number } {
  if (!raw) {
    return {};
  }
  const [name, id] = raw.split('\t');
  const cursorId = Number(id);
  if (!name || !Number.isFinite(cursorId)) {
    return {};
  }
  return { cursorName: name, cursorId };
}

organizationRoutes.get('/organization-units/roots', requireAuth, view, async (c) => {
  const data = await new OrganizationService(c.env.DB).roots(
    queryFlag(c.req.query('includeArchived')),
  );
  return c.json(success(data, c.get('requestId')));
});

organizationRoutes.get('/organization-units/search', requireAuth, view, async (c) => {
  const data = await new OrganizationService(c.env.DB).search({
    q: c.req.query('q')?.trim() || undefined,
    type: c.req.query('type') || undefined,
    province: c.req.query('province') || undefined,
    city: c.req.query('city') || undefined,
    importance: c.req.query('importance') || undefined,
    topicId: c.req.query('topicId') ? Number(c.req.query('topicId')) : undefined,
    ownerAccountId: c.req.query('ownerAccountId')
      ? Number(c.req.query('ownerAccountId'))
      : undefined,
    includeArchived: queryFlag(c.req.query('includeArchived')),
    includeInternal: queryFlag(c.req.query('includeInternal')),
    ...parseCursor(c.req.query('cursor')),
    limit: queryInt(c.req.query('limit'), 20, 1, 100),
  });
  return c.json(success(data, c.get('requestId')));
});

organizationRoutes.get('/organization-units/:id/children', requireAuth, view, async (c) => {
  const data = await new OrganizationService(c.env.DB).children(
    Number(c.req.param('id')),
    queryFlag(c.req.query('includeArchived')),
  );
  return c.json(success(data, c.get('requestId')));
});

organizationRoutes.get(
  '/organization-units/:id/merge-preview',
  requireAuth,
  requireAdmin,
  async (c) => {
    const targetId = Number(c.req.query('targetId'));
    const data = await new OrganizationService(c.env.DB).mergePreview(
      Number(c.req.param('id')),
      targetId,
    );
    return c.json(success(data, c.get('requestId')));
  },
);

organizationRoutes.get('/organization-units/:id', requireAuth, view, async (c) => {
  const data = await new OrganizationService(c.env.DB).get(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});

// slice-06 6D: customer map 360 overview (contacts/opportunities/contracts/assets/service).
organizationRoutes.get('/organization-units/:id/overview', requireAuth, view, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const data = await new OrganizationOverviewService(c.env.DB).overview(
    actor,
    Number(c.req.param('id')),
  );
  return c.json(success(data, c.get('requestId')));
});

organizationRoutes.post('/organization-units', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createOrganizationRequestSchema);
  const created = await new OrganizationService(c.env.DB).create({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

organizationRoutes.patch('/organization-units/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, patchOrganizationRequestSchema);
  const updated = await new OrganizationService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

organizationRoutes.post('/organization-units/:id/move', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, moveOrganizationRequestSchema);
  const updated = await new OrganizationService(c.env.DB).move({
    actor,
    id: Number(c.req.param('id')),
    parentId: body.parentId,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

organizationRoutes.post('/organization-units/:id/archive', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, archiveOrganizationRequestSchema);
  const updated = await new OrganizationService(c.env.DB).archive({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    confirmAffiliations: body.confirmAffiliations,
    restore: false,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

organizationRoutes.post('/organization-units/:id/restore', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, archiveOrganizationRequestSchema);
  const updated = await new OrganizationService(c.env.DB).archive({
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

organizationRoutes.post('/organization-units/:id/aliases', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createAliasRequestSchema);
  const updated = await new OrganizationService(c.env.DB).addAlias({
    actor,
    id: Number(c.req.param('id')),
    alias: body.alias,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')), 201);
});

organizationRoutes.delete(
  '/organization-units/:id/aliases/:aliasId',
  requireAuth,
  edit,
  async (c) => {
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const updated = await new OrganizationService(c.env.DB).removeAlias({
      actor,
      id: Number(c.req.param('id')),
      aliasId: Number(c.req.param('aliasId')),
      now: nowUtc(),
      requestId: c.get('requestId'),
      ipHash: await requestIpHash(c.req.raw, c.env),
    });
    return c.json(success(updated, c.get('requestId')));
  },
);

organizationRoutes.put('/organization-units/:id/topics', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, putOrganizationTopicsRequestSchema);
  const updated = await new OrganizationService(c.env.DB).replaceTopics({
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

organizationRoutes.post('/organization-units/:id/merge', requireAuth, requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, mergeOrganizationRequestSchema);
  const updated = await new OrganizationService(c.env.DB).merge({
    actor,
    sourceId: Number(c.req.param('id')),
    targetId: body.targetId,
    rowVersion: body.rowVersion,
    targetRowVersion: body.targetRowVersion,
    previewHash: body.previewHash,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});
