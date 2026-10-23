import { Hono } from 'hono';
import {
  cancelDeliveryOrderSchema,
  createDeliveryOrderSchema,
  deliveryContractOptionsQuerySchema,
  deliveryOrderQuerySchema,
  receiveDeliveryOrderSchema,
  reverseDeliveryOrderSchema,
  updateDeliveryOrderSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { requireAdmin, requireAuth, requireModule } from '../../middleware/session';
import { loadActor, requestOperationContext } from '../../lib/actor';
import { DeliveryService } from './delivery.service';

export const deliveryRoutes = new Hono<AppBindings>();

deliveryRoutes.use('/deliveries', requireAuth);
deliveryRoutes.use('/deliveries/*', requireAuth);

deliveryRoutes.post('/deliveries', requireModule('delivery', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const operationContext = await requestOperationContext(
    c.req.raw,
    c.env,
    actor.id,
    c.get('requestId'),
  );
  const body = await parseJson(c.req.raw, createDeliveryOrderSchema);
  const result = await new DeliveryService(c.env.DB).createDeliveryOrder(body, operationContext);
  return c.json(
    success({ ...result, fieldWarnings: operationContext.fieldWarnings }, c.get('requestId')),
    201,
  );
});

deliveryRoutes.get('/deliveries', requireModule('delivery', 'view'), async (c) => {
  const query = parseQuery(deliveryOrderQuerySchema, {
    contractId: c.req.query('contractId'),
    status: c.req.query('status'),
    q: c.req.query('q'),
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
  });

  const data = await new DeliveryService(c.env.DB).listDeliveryOrders(query);
  return c.json(success(data, c.get('requestId')));
});

deliveryRoutes.get('/deliveries/options', requireModule('delivery', 'view'), async (c) => {
  const query = parseQuery(deliveryContractOptionsQuerySchema, {
    contractId: c.req.query('contractId'),
  });

  const data = await new DeliveryService(c.env.DB).getDeliveryOptions(query.contractId);
  return c.json(success(data, c.get('requestId')));
});

deliveryRoutes.get('/deliveries/:id', requireModule('delivery', 'view'), async (c) => {
  const id = Number(c.req.param('id'));
  const data = await new DeliveryService(c.env.DB).getDeliveryOrder(id);
  return c.json(success(data, c.get('requestId')));
});

deliveryRoutes.patch('/deliveries/:id', requireModule('delivery', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const id = Number(c.req.param('id'));
  const operationContext = await requestOperationContext(
    c.req.raw,
    c.env,
    actor.id,
    c.get('requestId'),
  );
  const body = await parseJson(c.req.raw, updateDeliveryOrderSchema);
  const result = await new DeliveryService(c.env.DB).updateDeliveryOrder(
    id,
    body,
    operationContext,
  );
  return c.json(
    success({ ...result, fieldWarnings: operationContext.fieldWarnings }, c.get('requestId')),
  );
});

deliveryRoutes.post('/deliveries/:id/receive', requireModule('delivery', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const id = Number(c.req.param('id'));
  const operationContext = await requestOperationContext(
    c.req.raw,
    c.env,
    actor.id,
    c.get('requestId'),
  );
  const body = await parseJson(c.req.raw, receiveDeliveryOrderSchema);
  await new DeliveryService(c.env.DB).receiveDeliveryOrder(id, body, operationContext);
  return c.json(
    success({ ok: true, fieldWarnings: operationContext.fieldWarnings }, c.get('requestId')),
  );
});

deliveryRoutes.post('/deliveries/:id/cancel', requireModule('delivery', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const id = Number(c.req.param('id'));
  const body = await parseJson(c.req.raw, cancelDeliveryOrderSchema);
  await new DeliveryService(c.env.DB).cancelDeliveryOrder(
    id,
    body,
    await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
  );
  return c.json(success({ ok: true }, c.get('requestId')));
});

deliveryRoutes.post(
  '/deliveries/:id/reverse',
  requireModule('delivery', 'edit'),
  requireAdmin,
  async (c) => {
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const id = Number(c.req.param('id'));
    const body = await parseJson(c.req.raw, reverseDeliveryOrderSchema);
    await new DeliveryService(c.env.DB).reverseDeliveryOrder(
      id,
      body,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
    );
    return c.json(success({ ok: true }, c.get('requestId')));
  },
);
