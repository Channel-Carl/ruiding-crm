import { Hono } from 'hono';
import {
  createProductRequestSchema,
  createResearchTopicRequestSchema,
  moveResearchTopicRequestSchema,
  patchProductRequestSchema,
  patchResearchTopicRequestSchema,
  rowVersionRequestSchema,
  productMaintenanceConfigSchema,
  applyProductMaintenanceSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { queryFlag, queryInt } from '../../lib/query';
import { loadContractFieldAccess, requireAuth, requireModule } from '../../middleware/session';
import { AppError } from '../../lib/errors';
import { ProductService } from './product.service';
import { ResearchTopicService } from './topic.service';
import { ProductMaintenanceService } from './product-maintenance.service';

export const catalogRoutes = new Hono<AppBindings>();

const systemEdit = requireModule('system', 'edit');
const PRODUCT_SORT = new Set(['brand', 'model', 'category', 'updated_at', 'id']);

catalogRoutes.get('/products/:id/maintenance-config', requireAuth, async (c) => {
  const data = await new ProductMaintenanceService(c.env.DB).get(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});
catalogRoutes.put('/products/:id/maintenance-config', requireAuth, systemEdit, async (c) => {
  const body = await parseJson(c.req.raw, productMaintenanceConfigSchema);
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const data = await new ProductMaintenanceService(c.env.DB).save({
    ...body, productId: Number(c.req.param('id')), actor, now: nowUtc(),
    requestId: c.get('requestId'), ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(data, c.get('requestId')));
});
catalogRoutes.post('/products/:id/maintenance-config/apply', requireAuth, systemEdit, requireModule('asset', 'edit'), async (c) => {
  const body = await parseJson(c.req.raw, applyProductMaintenanceSchema);
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const data = await new ProductMaintenanceService(c.env.DB).applyBatch({
    accountId: actor.id, createdAt: nowUtc(), requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  }, body.afterAssetId, Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});

catalogRoutes.get('/products', requireAuth, async (c) => {
  if ((c.req.query('q')?.length ?? 0) > 200) throw new AppError('VALIDATION_ERROR', '搜索词不能超过 200 个字符');
  const sort = c.req.query('sort') ?? 'brand';
  const supplierIdStr = c.req.query('supplierId');
  const supplierId = supplierIdStr ? queryInt(supplierIdStr, 0, 1, 100000000) : undefined;
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const access = await loadContractFieldAccess(c.env.DB, {
    id: actor.id,
    isAdmin: actor.is_admin,
  });
  const data = await new ProductService(c.env.DB).list({
    q: c.req.query('q')?.trim() || undefined,
    brand: c.req.query('brand')?.trim() || undefined,
    category: c.req.query('category')?.trim() || undefined,
    inventoryMode: c.req.query('inventoryMode')?.trim() || undefined,
    supplierId: supplierId || undefined,
    includeInactive: queryFlag(c.req.query('includeInactive')),
    sort: PRODUCT_SORT.has(sort) ? sort : 'brand',
    page: queryInt(c.req.query('page'), 1, 1, 10000),
    pageSize: queryInt(c.req.query('pageSize'), 20, 1, 100),
    hasAmountAccess: access.amount,
  });
  return c.json(success(data, c.get('requestId')));
});

catalogRoutes.get('/products/brands', requireAuth, async (c) => {
  const brands = await new ProductService(c.env.DB).listBrands();
  return c.json(success(brands, c.get('requestId')));
});

catalogRoutes.get('/products/:id', requireAuth, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const access = await loadContractFieldAccess(c.env.DB, {
    id: actor.id,
    isAdmin: actor.is_admin,
  });
  const data = await new ProductService(c.env.DB).get(Number(c.req.param('id')), access.amount);
  return c.json(success(data, c.get('requestId')));
});

catalogRoutes.post('/products', requireAuth, systemEdit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createProductRequestSchema);
  const created = await new ProductService(c.env.DB).create({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

catalogRoutes.patch('/products/:id', requireAuth, systemEdit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, patchProductRequestSchema);
  const updated = await new ProductService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

catalogRoutes.post('/products/:id/activate', requireAuth, systemEdit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, rowVersionRequestSchema);
  const updated = await new ProductService(c.env.DB).setActive({
    actor,
    id: Number(c.req.param('id')),
    isActive: true,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

catalogRoutes.post('/products/:id/deactivate', requireAuth, systemEdit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, rowVersionRequestSchema);
  const updated = await new ProductService(c.env.DB).setActive({
    actor,
    id: Number(c.req.param('id')),
    isActive: false,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

catalogRoutes.get('/research-topics/tree', requireAuth, async (c) => {
  const data = await new ResearchTopicService(c.env.DB).tree(
    queryFlag(c.req.query('includeInactive')),
  );
  return c.json(success(data, c.get('requestId')));
});

catalogRoutes.post('/research-topics', requireAuth, systemEdit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createResearchTopicRequestSchema);
  const id = await new ResearchTopicService(c.env.DB).create({
    actor,
    name: body.name,
    parentId: body.parentId,
    sortOrder: body.sortOrder,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success({ id }, c.get('requestId')), 201);
});

catalogRoutes.patch('/research-topics/:id', requireAuth, systemEdit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, patchResearchTopicRequestSchema);
  await new ResearchTopicService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    name: body.name,
    sortOrder: body.sortOrder,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success({ ok: true }, c.get('requestId')));
});

catalogRoutes.post('/research-topics/:id/activate', requireAuth, systemEdit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, rowVersionRequestSchema);
  await new ResearchTopicService(c.env.DB).setActive({
    actor,
    id: Number(c.req.param('id')),
    isActive: true,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success({ ok: true }, c.get('requestId')));
});

catalogRoutes.post('/research-topics/:id/deactivate', requireAuth, systemEdit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, rowVersionRequestSchema);
  await new ResearchTopicService(c.env.DB).setActive({
    actor,
    id: Number(c.req.param('id')),
    isActive: false,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success({ ok: true }, c.get('requestId')));
});

catalogRoutes.post('/research-topics/:id/move', requireAuth, systemEdit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, moveResearchTopicRequestSchema);
  await new ResearchTopicService(c.env.DB).move({
    actor,
    id: Number(c.req.param('id')),
    parentId: body.parentId,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success({ ok: true }, c.get('requestId')));
});
