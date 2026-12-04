import { Hono } from 'hono';
import {
  confirmOpeningBalanceSchema,
  correctSerialRequestSchema,
  createInventoryAdjustmentSchema,
  createOpeningBalanceSchema,
  inventoryBatchListQuerySchema,
  inventoryBacklogQuerySchema,
  updateInventoryFocusSettingsSchema,
  updateInventoryFocusDecisionSchema,
  inventoryItemListQuerySchema,
  inventoryMovementListQuerySchema,
  queryInventoryAdjustmentSchema,
  queryOpeningBalanceSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { AppError } from '../../lib/errors';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import {
  hasModulePermission,
  requireAdmin,
  requireAuth,
  requireModule,
} from '../../middleware/session';
import { loadActor, requestOperationContext } from '../../lib/actor';
import { InventoryService } from './inventory.service';
import { InventoryAgingService } from './inventory-aging.service';

export const inventoryRoutes = new Hono<AppBindings>();

inventoryRoutes.use('/inventory/*', requireAuth);
inventoryRoutes.use('/inventory-adjustments', requireAuth);
inventoryRoutes.use('/inventory-adjustments/*', requireAuth);

inventoryRoutes.get('/inventory/availability', requireModule('inventory', 'view'), async (c) => {
  const data = await new InventoryService(c.env.DB).productAvailability();
  c.header('Cache-Control', 'private, no-store');
  return c.json(success(data, c.get('requestId')));
});

inventoryRoutes.get('/inventory/backlog', requireModule('inventory', 'view'), async (c) => {
  const query = parseQuery(inventoryBacklogQuerySchema, {
    salesWindowMonths: c.req.query('salesWindowMonths'),
    overdueAllocationDays: c.req.query('overdueAllocationDays'),
  });
  const canViewCost = await hasModulePermission(c.env.DB, c.get('account'), 'procurement', 'view');
  const data = await new InventoryAgingService(c.env.DB).backlog(query, canViewCost);
  c.header('Cache-Control', 'private, no-store');
  return c.json(success(data, c.get('requestId')));
});

inventoryRoutes.get(
  '/inventory/backlog/targets',
  requireModule('inventory', 'view'),
  requireModule('procurement', 'view'),
  async (c) => {
    const data = await new InventoryAgingService(c.env.DB).targets();
    c.header('Cache-Control', 'private, no-store');
    return c.json(success(data, c.get('requestId')));
  },
);

inventoryRoutes.put(
  '/inventory/backlog/settings',
  requireModule('inventory', 'view'),
  requireModule('inventory', 'edit'),
  requireModule('procurement', 'view'),
  async (c) => {
    const body = await parseJson(c.req.raw, updateInventoryFocusSettingsSchema);
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const data = await new InventoryAgingService(c.env.DB).updateFocusSettings(
      body,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
    );
    c.header('Cache-Control', 'private, no-store');
    return c.json(success(data, c.get('requestId')));
  },
);

inventoryRoutes.put(
  '/inventory/backlog/focus/:productId',
  requireModule('inventory', 'view'),
  requireModule('inventory', 'edit'),
  requireModule('procurement', 'view'),
  async (c) => {
    const productId = Number(c.req.param('productId'));
    if (!Number.isSafeInteger(productId) || productId <= 0)
      throw new AppError('VALIDATION_ERROR', '产品标识无效');
    const body = await parseJson(c.req.raw, updateInventoryFocusDecisionSchema);
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const data = await new InventoryAgingService(c.env.DB).updateFocusDecision(
      productId,
      body,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
    );
    c.header('Cache-Control', 'private, no-store');
    return c.json(success(data, c.get('requestId')));
  },
);

// --- Items ---
inventoryRoutes.get('/inventory/items', requireModule('inventory', 'view'), async (c) => {
  const query = parseQuery(inventoryItemListQuerySchema, {
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    productId: c.req.query('productId'),
    supplierId: c.req.query('supplierId'),
    ownership: c.req.query('ownership') || undefined,
    custodyStatus: c.req.query('custodyStatus') || undefined,
    intendedUse: c.req.query('intendedUse') || undefined,
    qualityStatus: c.req.query('qualityStatus') || undefined,
    sellableOnly: c.req.query('sellableOnly'),
    includeArchived: c.req.query('includeArchived'),
    sort: c.req.query('sort') || undefined,
  });

  const data = await new InventoryService(c.env.DB).listItems(query);
  return c.json(success(data, c.get('requestId')));
});

inventoryRoutes.get('/inventory/items/:id', requireModule('inventory', 'view'), async (c) => {
  const id = Number(c.req.param('id'));
  const data = await new InventoryService(c.env.DB).getItemDetail(id);
  return c.json(success(data, c.get('requestId')));
});

inventoryRoutes.post(
  '/inventory/items/:id/correct-serial',
  requireModule('inventory', 'edit'),
  async (c) => {
    const id = Number(c.req.param('id'));
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, correctSerialRequestSchema);
    const data = await new InventoryService(c.env.DB).correctSerial(
      id,
      body,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
    );
    return c.json(success(data, c.get('requestId')));
  },
);

// --- Batches ---
inventoryRoutes.get('/inventory/batch-groups', requireModule('inventory', 'view'), async (c) => {
  const query = parseQuery(inventoryBatchListQuerySchema, c.req.query());
  const data = await new InventoryService(c.env.DB).listBatchGroups(query);
  return c.json(success(data, c.get('requestId')));
});

inventoryRoutes.get('/inventory/batches', requireModule('inventory', 'view'), async (c) => {
  const query = parseQuery(inventoryBatchListQuerySchema, {
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    productId: c.req.query('productId'),
    supplierId: c.req.query('supplierId'),
    ownership: c.req.query('ownership') || undefined,
    custodyStatus: c.req.query('custodyStatus') || undefined,
    qualityStatus: c.req.query('qualityStatus') || undefined,
    sellableOnly: c.req.query('sellableOnly'),
  });

  const data = await new InventoryService(c.env.DB).listBatches(query);
  return c.json(success(data, c.get('requestId')));
});

inventoryRoutes.get('/inventory/batches/:id', requireModule('inventory', 'view'), async (c) => {
  const id = Number(c.req.param('id'));
  const data = await new InventoryService(c.env.DB).getBatchDetail(id);
  return c.json(success(data, c.get('requestId')));
});

inventoryRoutes.get(
  '/inventory/batches/:id/verify-balance',
  requireModule('inventory', 'view'),
  async (c) => {
    const id = Number(c.req.param('id'));
    const data = await new InventoryService(c.env.DB).verifyBatchBalance(id);
    return c.json(success(data, c.get('requestId')));
  },
);

// --- Movements ---
inventoryRoutes.get('/inventory/movements', requireModule('inventory', 'view'), async (c) => {
  const query = parseQuery(inventoryMovementListQuerySchema, {
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    inventoryItemId: c.req.query('inventoryItemId'),
    inventoryBatchId: c.req.query('inventoryBatchId'),
    movementType: c.req.query('movementType') || undefined,
    referenceType: c.req.query('referenceType') || undefined,
  });

  const data = await new InventoryService(c.env.DB).listMovements(query);
  return c.json(success(data, c.get('requestId')));
});

// --- Inventory Adjustments (Admin) ---
inventoryRoutes.get('/inventory-adjustments', requireModule('inventory', 'view'), async (c) => {
  const query = parseQuery(queryInventoryAdjustmentSchema, {
    adjustmentType: c.req.query('adjustmentType'),
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
  });
  const data = await new InventoryService(c.env.DB).listInventoryAdjustments(query);
  return c.json(success(data, c.get('requestId')));
});

inventoryRoutes.post(
  '/inventory-adjustments',
  requireModule('inventory', 'edit'),
  requireAdmin,
  async (c) => {
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, createInventoryAdjustmentSchema);
    const data = await new InventoryService(c.env.DB).createInventoryAdjustment(
      body,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
    );
    return c.json(success(data, c.get('requestId')), 201);
  },
);

// --- Opening Balances ---
inventoryRoutes.get(
  '/inventory/opening-balances',
  requireModule('inventory', 'view'),
  async (c) => {
    const query = parseQuery(queryOpeningBalanceSchema, {
      productId: c.req.query('productId'),
      page: c.req.query('page'),
      pageSize: c.req.query('pageSize'),
    });
    const data = await new InventoryService(c.env.DB).listOpeningBalances(query);
    return c.json(success(data, c.get('requestId')));
  },
);

inventoryRoutes.post(
  '/inventory/opening-balances',
  requireModule('inventory', 'edit'),
  async (c) => {
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, createOpeningBalanceSchema);
    const data = await new InventoryService(c.env.DB).createOpeningBalance(
      body,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
    );
    return c.json(success(data, c.get('requestId')), 201);
  },
);

inventoryRoutes.post(
  '/inventory/opening-balances/:id/confirm',
  requireModule('inventory', 'edit'),
  async (c) => {
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const id = Number(c.req.param('id'));
    const body = await parseJson(c.req.raw, confirmOpeningBalanceSchema);
    await new InventoryService(c.env.DB).confirmOpeningBalance(
      id,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
      body.serialNos,
    );
    return c.json(success({ ok: true }, c.get('requestId')));
  },
);
