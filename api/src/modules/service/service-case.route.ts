import { Hono } from 'hono';
import {
  createServiceContactRequestSchema,
  createServiceOrganizationRequestSchema,
  serviceContactOptionsQuerySchema,
  serviceOrganizationOptionsQuerySchema,
  archiveServiceCaseRequestSchema,
  cancelServiceCaseRequestSchema,
  changeServiceStatusRequestSchema,
  closeServiceCaseRequestSchema,
  createActionRequestSchema,
  createServiceCaseRequestSchema,
  followUpServiceCaseRequestSchema,
  patchServiceCaseRequestSchema,
  putServiceCaseAssetsRequestSchema,
  resolveServiceCaseRequestSchema,
  restoreServiceCaseRequestSchema,
  serviceCaseListQuerySchema,
  serviceCaseAssetOptionsQuerySchema,
  servicePartInputSchema,
  voidServiceActionRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { requireAuth, requireModule } from '../../middleware/session';
import { ContactService } from '../contact/contact.service';
import { OrganizationService } from '../organization/organization.service';
import { ServiceCaseService } from './service-case.service';

export const serviceCaseRoutes = new Hono<AppBindings>();
const view = requireModule('service', 'view');
const edit = requireModule('service', 'edit');
const archivePerm = requireModule('service', 'archive');

function listQuery(c: { req: { query: (key: string) => string | undefined } }) {
  return parseQuery(serviceCaseListQuerySchema, {
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    status: c.req.query('status') || undefined,
    priority: c.req.query('priority') || undefined,
    ownerAccountId: c.req.query('ownerAccountId'),
    assetId: c.req.query('assetId'),
    contractId: c.req.query('contractId'),
    installedOrganizationUnitId: c.req.query('installedOrganizationUnitId'),
    type: c.req.query('type') || undefined,
    chargeType: c.req.query('chargeType') || undefined,
    scheduledFrom: c.req.query('scheduledFrom') || undefined,
    scheduledTo: c.req.query('scheduledTo') || undefined,
    reportedFrom: c.req.query('reportedFrom') || undefined,
    reportedTo: c.req.query('reportedTo') || undefined,
    overdue: (c.req.query('overdue') || undefined) as 'true' | 'false' | undefined,
    done: (c.req.query('done') || undefined) as 'true' | 'false' | undefined,
    archived: (c.req.query('archived') || undefined) as 'true' | 'false' | undefined,
  });
}

serviceCaseRoutes.get('/service-cases', requireAuth, view, async (c) => {
  const query = listQuery(c);
  const data = await new ServiceCaseService(c.env.DB).list({
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    sort: c.req.query('sort') || undefined,
    nowIso: nowUtc(),
  });
  return c.json(success(data, c.get('requestId')));
});

serviceCaseRoutes.get('/service-cases/stats', requireAuth, view, async (c) => {
  const data = await new ServiceCaseService(c.env.DB).stats(nowUtc());
  return c.json(success(data, c.get('requestId')));
});

serviceCaseRoutes.get('/service-cases/asset-options', requireAuth, edit, async (c) => {
  const query = parseQuery(serviceCaseAssetOptionsQuerySchema, {
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    contractId: c.req.query('contractId'),
    assetId: c.req.query('assetId'),
  });
  const data = await new ServiceCaseService(c.env.DB).assetOptions({
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
  });
  return c.json(success(data, c.get('requestId')));
});

serviceCaseRoutes.post('/service-cases', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createServiceCaseRequestSchema);
  const created = await new ServiceCaseService(c.env.DB).create({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

// 售后编辑可使用基础候选及新增；客户管理接口仍保持原权限。
serviceCaseRoutes.get('/service-cases/contact-options', requireAuth, edit, async (c) => {
  const query = parseQuery(serviceContactOptionsQuerySchema, {
    q: c.req.query('q'),
    organizationUnitId: c.req.query('organizationUnitId'),
  });
  const data = await new ContactService(c.env.DB).list({
    ...query,
    includeDescendants: true,
    includeArchived: false,
    limit: 20,
  });
  const items = data.items.map(({ id, name, title, primaryOrganizationPath }) => ({
    id,
    name,
    title,
    primaryOrganizationPath,
  }));
  return c.json(success({ items }, c.get('requestId')));
});

serviceCaseRoutes.get('/service-cases/organization-options', requireAuth, edit, async (c) => {
  const query = parseQuery(serviceOrganizationOptionsQuerySchema, { q: c.req.query('q') });
  const data = await new OrganizationService(c.env.DB).search({
    ...query,
    includeArchived: false,
    includeInternal: false,
    limit: 10,
  });
  const items = data.items.map(({ id, name, path }) => ({ id, name, path }));
  return c.json(success({ items }, c.get('requestId')));
});

serviceCaseRoutes.post('/service-cases/contacts', requireAuth, edit, async (c) => {
  const body = await parseJson(c.req.raw, createServiceContactRequestSchema);
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const created = await new ContactService(c.env.DB).create({
    ...body,
    actor,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

serviceCaseRoutes.post('/service-cases/organizations', requireAuth, edit, async (c) => {
  const body = await parseJson(c.req.raw, createServiceOrganizationRequestSchema);
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const created = await new OrganizationService(c.env.DB).create({
    ...body,
    actor,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

serviceCaseRoutes.get('/service-cases/:id', requireAuth, view, async (c) => {
  const data = await new ServiceCaseService(c.env.DB).get(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});

serviceCaseRoutes.patch('/service-cases/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, patchServiceCaseRequestSchema);
  const updated = await new ServiceCaseService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

serviceCaseRoutes.put('/service-cases/:id/assets', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, putServiceCaseAssetsRequestSchema);
  const updated = await new ServiceCaseService(c.env.DB).putAssets({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

serviceCaseRoutes.post('/service-cases/:id/change-status', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, changeServiceStatusRequestSchema);
  const updated = await new ServiceCaseService(c.env.DB).changeStatus({
    actor,
    id: Number(c.req.param('id')),
    toStatus: body.toStatus,
    reason: body.reason,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

serviceCaseRoutes.post('/service-cases/:id/resolve', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, resolveServiceCaseRequestSchema);
  const updated = await new ServiceCaseService(c.env.DB).resolve({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

serviceCaseRoutes.post('/service-cases/:id/close', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, closeServiceCaseRequestSchema);
  const updated = await new ServiceCaseService(c.env.DB).close({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    confirmedComplete: body.confirmedComplete,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

serviceCaseRoutes.post('/service-cases/:id/cancel', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, cancelServiceCaseRequestSchema);
  const updated = await new ServiceCaseService(c.env.DB).cancel({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

serviceCaseRoutes.post('/service-cases/:id/create-follow-up', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, followUpServiceCaseRequestSchema);
  const created = await new ServiceCaseService(c.env.DB).createFollowUp({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

serviceCaseRoutes.post('/service-cases/:id/archive', requireAuth, archivePerm, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, archiveServiceCaseRequestSchema);
  const updated = await new ServiceCaseService(c.env.DB).archive({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

serviceCaseRoutes.post('/service-cases/:id/restore', requireAuth, archivePerm, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, restoreServiceCaseRequestSchema);
  const updated = await new ServiceCaseService(c.env.DB).restore({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

serviceCaseRoutes.get('/service-cases/:id/actions', requireAuth, view, async (c) => {
  const data = await new ServiceCaseService(c.env.DB).listActions(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});

serviceCaseRoutes.post('/service-cases/:id/actions', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createActionRequestSchema);
  const data = await new ServiceCaseService(c.env.DB).createAction({
    actor,
    serviceCaseId: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(data, c.get('requestId')), 201);
});

serviceCaseRoutes.post('/service-actions/:id/void', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, voidServiceActionRequestSchema);
  const data = await new ServiceCaseService(c.env.DB).voidAction({
    actor,
    actionId: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(data, c.get('requestId')));
});

serviceCaseRoutes.get('/service-cases/:id/parts', requireAuth, view, async (c) => {
  const data = await new ServiceCaseService(c.env.DB).listParts(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});

serviceCaseRoutes.post('/service-cases/:id/parts', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, servicePartInputSchema);
  const data = await new ServiceCaseService(c.env.DB).upsertPart({
    actor,
    serviceCaseId: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(data, c.get('requestId')), 201);
});

serviceCaseRoutes.patch('/service-cases/:id/parts/:partId', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, servicePartInputSchema);
  const data = await new ServiceCaseService(c.env.DB).upsertPart({
    actor,
    serviceCaseId: Number(c.req.param('id')),
    partId: Number(c.req.param('partId')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(data, c.get('requestId')));
});

serviceCaseRoutes.delete('/service-cases/:id/parts/:partId', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const data = await new ServiceCaseService(c.env.DB).deletePart({
    actor,
    serviceCaseId: Number(c.req.param('id')),
    partId: Number(c.req.param('partId')),
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(data, c.get('requestId')));
});
