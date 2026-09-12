import { Hono } from 'hono';
import {
  correctSerialRequestSchema,
  directInitialStockInRequestSchema,
  inventoryBatchListQuerySchema,
  inventoryItemListQuerySchema,
  inventoryMovementListQuerySchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { requireAuth, requireModule } from '../../middleware/session';
import { loadActor } from '../../lib/actor';
import { InventoryService } from './inventory.service';

export const inventoryRoutes = new Hono<AppBindings>();

inventoryRoutes.use('/inventory/*', requireAuth);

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
  });

  const data = await new InventoryService(c.env.DB).listItems(query);
  return c.json(success(data, c.get('requestId')));
});

inventoryRoutes.get('/inventory/items/:id', requireModule('inventory', 'view'), async (c) => {
  const id = Number(c.req.param('id'));
  const data = await new InventoryService(c.env.DB).getItemDetail(id);
  return c.json(success(data, c.get('requestId')));
});

inventoryRoutes.post('/inventory/items/:id/correct-serial', requireModule('inventory', 'edit'), async (c) => {
  const id = Number(c.req.param('id'));
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, correctSerialRequestSchema);
  const data = await new InventoryService(c.env.DB).correctSerial(id, body, actor.id);
  return c.json(success(data, c.get('requestId')));
});

// --- Batches ---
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

inventoryRoutes.get('/inventory/batches/:id/verify-balance', requireModule('inventory', 'view'), async (c) => {
  const id = Number(c.req.param('id'));
  const data = await new InventoryService(c.env.DB).verifyBatchBalance(id);
  return c.json(success(data, c.get('requestId')));
});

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

// --- Initial Stock In ---
inventoryRoutes.post('/inventory/initial-stock-in', requireModule('inventory', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, directInitialStockInRequestSchema);
  const data = await new InventoryService(c.env.DB).initialStockIn(body, actor.id);
  return c.json(success(data, c.get('requestId')), 201);
});

