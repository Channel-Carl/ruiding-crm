import { Hono } from 'hono';
import {
  createSupplyAllocationSchema,
  releaseSupplyAllocationSchema,
  reassignSupplyAllocationSchema,
  supplyAllocationQuerySchema,
  verifyFulfillmentBaselineSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { requireAuth, requireModule } from '../../middleware/session';
import { loadActor } from '../../lib/actor';
import { AllocationService } from './allocation.service';

export const allocationRoutes = new Hono<AppBindings>();

allocationRoutes.use('/contract-items/*', requireAuth);
allocationRoutes.use('/contracts/*', requireAuth);
allocationRoutes.use('/supply-allocations', requireAuth);
allocationRoutes.use('/supply-allocations/*', requireAuth);

// --- Contract Item Supply Overview & Baseline ---

allocationRoutes.get('/contract-items/:id/supply', requireModule('contract', 'view'), async (c) => {
  const id = Number(c.req.param('id'));
  const data = await new AllocationService(c.env.DB).getContractItemSupply(id);
  return c.json(success(data, c.get('requestId')));
});

allocationRoutes.post(
  '/contract-items/:id/fulfillment-baseline',
  requireModule('contract', 'edit'),
  async (c) => {
    const id = Number(c.req.param('id'));
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, verifyFulfillmentBaselineSchema);
    await new AllocationService(c.env.DB).verifyBaseline(id, body, actor.id);
    return c.json(success({ ok: true }, c.get('requestId')));
  },
);

allocationRoutes.post(
  '/supply-allocations/:id/reassign',
  requireModule('inventory', 'edit'),
  async (c) => {
    const id = Number(c.req.param('id'));
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, reassignSupplyAllocationSchema);
    await new AllocationService(c.env.DB).reassignAllocation(id, body, actor.id);
    return c.json(success({ ok: true }, c.get('requestId')));
  },
);

allocationRoutes.get(
  '/contracts/:id/supply-overview',
  requireModule('contract', 'view'),
  async (c) => {
    const id = Number(c.req.param('id'));
    const data = await new AllocationService(c.env.DB).getContractSupplyOverview(id);
    return c.json(success(data, c.get('requestId')));
  },
);

// --- Supply Allocations ---

allocationRoutes.post('/supply-allocations', requireModule('inventory', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createSupplyAllocationSchema);
  const id = await new AllocationService(c.env.DB).createAllocation(body, actor.id);
  return c.json(success({ id }, c.get('requestId')), 201);
});

allocationRoutes.post(
  '/supply-allocations/:id/release',
  requireModule('inventory', 'edit'),
  async (c) => {
    const id = Number(c.req.param('id'));
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, releaseSupplyAllocationSchema);
    await new AllocationService(c.env.DB).releaseAllocation(id, body.reason, actor.id);
    return c.json(success({ ok: true }, c.get('requestId')));
  },
);

allocationRoutes.get('/supply-allocations', requireModule('inventory', 'view'), async (c) => {
  const query = parseQuery(supplyAllocationQuerySchema, {
    contractItemId: c.req.query('contractItemId'),
    contractId: c.req.query('contractId'),
    status: c.req.query('status'),
    allocationSourceType: c.req.query('allocationSourceType'),
    inventoryItemId: c.req.query('inventoryItemId'),
    purchaseOrderItemId: c.req.query('purchaseOrderItemId'),
  });

  const data = await new AllocationService(c.env.DB).listAllocations(query);
  return c.json(success(data, c.get('requestId')));
});
