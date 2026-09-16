import { Hono } from 'hono';
import {
  archiveSupplierRequestSchema,
  createSupplierRequestSchema,
  patchSupplierRequestSchema,
  rowVersionRequestSchema,
  setProductSuppliersRequestSchema,
  supplierListQuerySchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { clientIp } from '../../lib/origin';
import { hashIp } from '../../lib/crypto';
import { nowUtc } from '../../lib/constants';
import { requireAuth, requireModule } from '../../middleware/session';
import { loadActor, requireIpPepper } from '../../lib/actor';
import { SupplierService } from './supplier.service';

export const supplierRoutes = new Hono<AppBindings>();

supplierRoutes.use('/suppliers', requireAuth);
supplierRoutes.use('/suppliers/*', requireAuth);
supplierRoutes.use('/products/:id/suppliers', requireAuth);

supplierRoutes.get('/suppliers', requireModule('procurement', 'view'), async (c) => {
  const query = parseQuery(supplierListQuerySchema, {
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    isActive: c.req.query('isActive'),
    defaultCurrency: c.req.query('defaultCurrency') || undefined,
    includeArchived: c.req.query('includeArchived'),
  });
  const data = await new SupplierService(c.env.DB).list(query);
  return c.json(success(data, c.get('requestId')));
});

supplierRoutes.get('/suppliers/:id', requireModule('procurement', 'view'), async (c) => {
  const id = Number(c.req.param('id'));
  const data = await new SupplierService(c.env.DB).get(id);
  return c.json(success(data, c.get('requestId')));
});

supplierRoutes.post('/suppliers', requireModule('procurement', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createSupplierRequestSchema);
  const data = await new SupplierService(c.env.DB).create({
    actor,
    data: body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success(data, c.get('requestId')), 201);
});

supplierRoutes.patch('/suppliers/:id', requireModule('procurement', 'edit'), async (c) => {
  const id = Number(c.req.param('id'));
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, patchSupplierRequestSchema);
  const data = await new SupplierService(c.env.DB).patch({
    id,
    actor,
    data: body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success(data, c.get('requestId')));
});

supplierRoutes.post('/suppliers/:id/archive', requireModule('procurement', 'archive'), async (c) => {
  const id = Number(c.req.param('id'));
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, archiveSupplierRequestSchema);
  const data = await new SupplierService(c.env.DB).archive({
    id,
    actor,
    rowVersion: body.rowVersion,
    restore: false,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success(data, c.get('requestId')));
});

supplierRoutes.post('/suppliers/:id/restore', requireModule('procurement', 'archive'), async (c) => {
  const id = Number(c.req.param('id'));
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, archiveSupplierRequestSchema);
  const data = await new SupplierService(c.env.DB).archive({
    id,
    actor,
    rowVersion: body.rowVersion,
    restore: true,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success(data, c.get('requestId')));
});

supplierRoutes.get('/products/:id/suppliers', requireModule('procurement', 'view'), async (c) => {
  const productId = Number(c.req.param('id'));
  const data = await new SupplierService(c.env.DB).listProductSuppliers(productId);
  return c.json(success(data, c.get('requestId')));
});

supplierRoutes.put('/products/:id/suppliers', requireModule('procurement', 'edit'), async (c) => {
  const productId = Number(c.req.param('id'));
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, setProductSuppliersRequestSchema);
  const data = await new SupplierService(c.env.DB).setProductSuppliers({
    productId,
    actor,
    data: body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success(data, c.get('requestId')));
});
