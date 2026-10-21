import { Hono } from 'hono';
import {
  archiveAssetRequestSchema,
  assetListQuerySchema,
  changeAssetStatusRequestSchema,
  createAssetRequestSchema,
  generateAssetsRequestSchema,
  patchAssetRequestSchema,
  recordEventRequestSchema,
  restoreAssetRequestSchema,
  splitAssetRequestSchema,
  transferAssetRequestSchema,
  createMaintenancePlanSchema,
  updateMaintenancePlanSchema,
  completeMaintenancePlanSchema,
  archiveMaintenancePlanSchema,
  maintenanceListQuerySchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { requireAuth, requireModule } from '../../middleware/session';
import { AssetService } from './asset.service';
import { AssetMaintenanceService } from './asset-maintenance.service';

export const assetRoutes = new Hono<AppBindings>();
const view = requireModule('asset', 'view');
const edit = requireModule('asset', 'edit');
const archivePerm = requireModule('asset', 'archive');

assetRoutes.get('/asset-maintenance-plans', requireAuth, view, async (c) => {
  const query = parseQuery(maintenanceListQuerySchema, c.req.query());
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const result = await new AssetMaintenanceService(c.env.DB).list({
    ...query,
    actor,
    now: nowUtc(),
  });
  return c.json(success(result, c.get('requestId')));
});

assetRoutes.post('/assets/:id/maintenance-plans', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const fields = await parseJson(c.req.raw, createMaintenancePlanSchema);
  const data = await new AssetMaintenanceService(c.env.DB).create({
    actor,
    fields,
    assetId: Number(c.req.param('id')),
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(data, c.get('requestId')), 201);
});

assetRoutes.put('/assets/:id/maintenance-plans/:planId', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const { rowVersion, ...fields } = await parseJson(c.req.raw, updateMaintenancePlanSchema);
  const data = await new AssetMaintenanceService(c.env.DB).update({
    actor,
    fields,
    rowVersion,
    assetId: Number(c.req.param('id')),
    id: Number(c.req.param('planId')),
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(data, c.get('requestId')));
});

assetRoutes.post('/assets/:id/maintenance-plans/:planId/complete', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, completeMaintenancePlanSchema);
  const data = await new AssetMaintenanceService(c.env.DB).complete({
    actor,
    ...body,
    assetId: Number(c.req.param('id')),
    id: Number(c.req.param('planId')),
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(data, c.get('requestId')));
});

assetRoutes.post(
  '/assets/:id/maintenance-plans/:planId/archive',
  requireAuth,
  archivePerm,
  async (c) => {
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, archiveMaintenancePlanSchema);
    const data = await new AssetMaintenanceService(c.env.DB).archive({
      actor,
      ...body,
      assetId: Number(c.req.param('id')),
      id: Number(c.req.param('planId')),
      now: nowUtc(),
      requestId: c.get('requestId'),
      ipHash: await requestIpHash(c.req.raw, c.env),
    });
    return c.json(success(data, c.get('requestId')));
  },
);

function listQuery(c: { req: { query: (key: string) => string | undefined } }) {
  return parseQuery(assetListQuerySchema, {
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    brand: c.req.query('brand') || undefined,
    model: c.req.query('model') || undefined,
    productId: c.req.query('productId'),
    contractId: c.req.query('contractId'),
    ownerOrganizationUnitId: c.req.query('ownerOrganizationUnitId'),
    installedOrganizationUnitId: c.req.query('installedOrganizationUnitId'),
    custodianContactId: c.req.query('custodianContactId'),
    sourceType: c.req.query('sourceType') || undefined,
    lifecycleStatus: c.req.query('lifecycleStatus') || undefined,
    serviceOwnerAccountId: c.req.query('serviceOwnerAccountId'),
    purchaseDateFrom: c.req.query('purchaseDateFrom') || undefined,
    purchaseDateTo: c.req.query('purchaseDateTo') || undefined,
    installDateFrom: c.req.query('installDateFrom') || undefined,
    installDateTo: c.req.query('installDateTo') || undefined,
    olderThanFiveYears: (c.req.query('olderThanFiveYears') || undefined) as
      'true' | 'false' | undefined,
    warrantyExpiring: (c.req.query('warrantyExpiring') || undefined) as
      'true' | 'false' | undefined,
    maintenanceOverdue: (c.req.query('maintenanceOverdue') || undefined) as
      'true' | 'false' | undefined,
    competitor: (c.req.query('competitor') || undefined) as 'true' | 'false' | undefined,
    archived: (c.req.query('archived') || undefined) as 'true' | 'false' | undefined,
  });
}

assetRoutes.get('/assets/aggregations', requireAuth, view, async (c) => {
  const query = listQuery(c);
  const data = await new AssetService(c.env.DB).aggregations({
    ...query,
    groupLimit: c.req.query('groupLimit') ? Number(c.req.query('groupLimit')) : undefined,
    nowIso: nowUtc(),
  });
  return c.json(success(data, c.get('requestId')));
});

assetRoutes.get('/assets', requireAuth, view, async (c) => {
  const query = listQuery(c);
  const nowIso = nowUtc();
  const data = await new AssetService(c.env.DB).list({
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    sort: c.req.query('sort') || undefined,
    nowIso,
  });
  return c.json(success(data, c.get('requestId')));
});

assetRoutes.post('/assets', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createAssetRequestSchema);
  const created = await new AssetService(c.env.DB).create({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

assetRoutes.get('/assets/:id', requireAuth, view, async (c) => {
  const data = await new AssetService(c.env.DB).get(Number(c.req.param('id')), nowUtc());
  return c.json(success(data, c.get('requestId')));
});

assetRoutes.patch('/assets/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, patchAssetRequestSchema);
  const updated = await new AssetService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

assetRoutes.post('/assets/:id/archive', requireAuth, archivePerm, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, archiveAssetRequestSchema);
  const updated = await new AssetService(c.env.DB).archive({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

assetRoutes.post('/assets/:id/restore', requireAuth, archivePerm, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, restoreAssetRequestSchema);
  const updated = await new AssetService(c.env.DB).restore({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

assetRoutes.post('/contract-items/:id/generate-assets', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, generateAssetsRequestSchema);
  const created = await new AssetService(c.env.DB).generateFromContractItem({
    actor,
    contractItemId: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

assetRoutes.post('/assets/:id/split', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, splitAssetRequestSchema);
  const result = await new AssetService(c.env.DB).split({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(result, c.get('requestId')));
});

assetRoutes.post('/assets/:id/record-delivery', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, recordEventRequestSchema);
  const updated = await new AssetService(c.env.DB).recordDelivery({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    date: body.date,
    note: body.note,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

assetRoutes.post('/assets/:id/record-installation', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, recordEventRequestSchema);
  const updated = await new AssetService(c.env.DB).recordInstallation({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    date: body.date,
    note: body.note,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

assetRoutes.post('/assets/:id/record-acceptance', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, recordEventRequestSchema);
  const updated = await new AssetService(c.env.DB).recordAcceptance({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    date: body.date,
    note: body.note,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

assetRoutes.post('/assets/:id/transfer', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, transferAssetRequestSchema);
  const updated = await new AssetService(c.env.DB).transfer({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

assetRoutes.post('/assets/:id/change-status', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, changeAssetStatusRequestSchema);
  const updated = await new AssetService(c.env.DB).changeStatus({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

assetRoutes.get('/assets/:id/history', requireAuth, view, async (c) => {
  const data = await new AssetService(c.env.DB).history(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});
