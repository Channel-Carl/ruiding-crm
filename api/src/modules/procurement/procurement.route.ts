import { Hono } from 'hono';
import {
  cancelPurchaseOrderSchema,
  cancelPurchaseOrderItemQuantitySchema,
  changePurchaseOrderItemPriceSchema,
  createGoodsReceiptSchema,
  createLogisticsBatchSchema,
  createPurchaseOrderSchema,
  orderPurchaseOrderSchema,
  purchaseOrderQuerySchema,
  reverseGoodsReceiptSchema,
  updateLogisticsBatchSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import {
  hasModulePermission,
  requireAdmin,
  requireAuth,
  requireModule,
} from '../../middleware/session';
import { loadActor } from '../../lib/actor';
import { ProcurementService } from './procurement.service';

export const procurementRoutes = new Hono<AppBindings>();

procurementRoutes.use('/purchase-orders', requireAuth);
procurementRoutes.use('/purchase-orders/*', requireAuth);
procurementRoutes.use('/goods-receipts', requireAuth);
procurementRoutes.use('/goods-receipts/*', requireAuth);
procurementRoutes.use('/purchase-logistics-batches/*', requireAuth);

// --- Purchase Orders ---

procurementRoutes.post('/purchase-orders', requireModule('procurement', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createPurchaseOrderSchema);
  const id = await new ProcurementService(c.env.DB).createPurchaseOrder(body, actor.id);
  return c.json(success({ id }, c.get('requestId')), 201);
});

procurementRoutes.get('/purchase-orders', requireModule('procurement', 'view'), async (c) => {
  const query = parseQuery(purchaseOrderQuerySchema, {
    q: c.req.query('q'),
    supplierId: c.req.query('supplierId'),
    status: c.req.query('status'),
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
  });

  const account = c.get('account')!;
  const service = new ProcurementService(c.env.DB);
  const includeCosts = await hasModulePermission(c.env.DB, account, 'supply_cost', 'view');
  const data = await service.listPurchaseOrders(query, includeCosts);
  return c.json(success(data, c.get('requestId')));
});

procurementRoutes.get('/purchase-orders/:id', requireModule('procurement', 'view'), async (c) => {
  const id = Number(c.req.param('id'));
  const account = c.get('account')!;
  const service = new ProcurementService(c.env.DB);
  const includeCosts = await hasModulePermission(c.env.DB, account, 'supply_cost', 'view');
  const data = await service.getPurchaseOrder(id, includeCosts);
  return c.json(success(data, c.get('requestId')));
});

procurementRoutes.post('/purchase-orders/:id/order', requireModule('procurement', 'edit'), async (c) => {
  const id = Number(c.req.param('id'));
  const body = await parseJson(c.req.raw, orderPurchaseOrderSchema);
  await new ProcurementService(c.env.DB).orderPurchaseOrder(id, body.orderDate ?? '', body.rowVersion);
  return c.json(success({ ok: true }, c.get('requestId')));
});

procurementRoutes.post('/purchase-orders/:id/cancel', requireModule('procurement', 'edit'), async (c) => {
  const id = Number(c.req.param('id'));
  const body = await parseJson(c.req.raw, cancelPurchaseOrderSchema);
  await new ProcurementService(c.env.DB).cancelPurchaseOrder(id, body.reason, body.rowVersion);
  return c.json(success({ ok: true }, c.get('requestId')));
});

procurementRoutes.post('/purchase-orders/:id/items/:itemId/cancel-quantity', requireModule('procurement', 'edit'), async (c) => {
  const purchaseOrderId = Number(c.req.param('id'));
  const itemId = Number(c.req.param('itemId'));
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, cancelPurchaseOrderItemQuantitySchema);
  await new ProcurementService(c.env.DB).cancelPurchaseOrderItemQuantity(
    purchaseOrderId,
    itemId,
    body,
    actor.id,
  );
  return c.json(success({ ok: true }, c.get('requestId')));
});

procurementRoutes.post('/purchase-orders/:id/items/:itemId/change-price', requireModule('procurement', 'edit'), async (c) => {
  const purchaseOrderId = Number(c.req.param('id'));
  const itemId = Number(c.req.param('itemId'));
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, changePurchaseOrderItemPriceSchema);
  await new ProcurementService(c.env.DB).changePurchaseOrderItemPrice(
    purchaseOrderId,
    itemId,
    body,
    actor.id,
  );
  return c.json(success({ ok: true }, c.get('requestId')));
});

procurementRoutes.post('/purchase-orders/:id/close', requireModule('procurement', 'edit'), async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json<{ rowVersion: number }>();
  await new ProcurementService(c.env.DB).closePurchaseOrder(id, body.rowVersion);
  return c.json(success({ ok: true }, c.get('requestId')));
});

// --- Logistics Batches ---

procurementRoutes.post('/purchase-orders/:id/logistics', requireModule('procurement', 'edit'), async (c) => {
  const poId = Number(c.req.param('id'));
  const rawBody = await c.req.json();
  const body = createLogisticsBatchSchema.parse({ ...rawBody, purchaseOrderId: poId });
  const id = await new ProcurementService(c.env.DB).createLogisticsBatch(body);
  return c.json(success({ id }, c.get('requestId')), 201);
});

procurementRoutes.put('/purchase-logistics-batches/:id', requireModule('procurement', 'edit'), async (c) => {
  const id = Number(c.req.param('id'));
  const body = await parseJson(c.req.raw, updateLogisticsBatchSchema);
  await new ProcurementService(c.env.DB).updateLogisticsBatch(id, body);
  return c.json(success({ ok: true }, c.get('requestId')));
});

// --- Goods Receipts ---

procurementRoutes.post('/goods-receipts', requireModule('procurement', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createGoodsReceiptSchema);
  const id = await new ProcurementService(c.env.DB).createGoodsReceipt(body, actor.id);
  return c.json(success({ id }, c.get('requestId')), 201);
});

procurementRoutes.post('/goods-receipts/:id/confirm', requireModule('procurement', 'edit'), async (c) => {
  const receiptId = Number(c.req.param('id'));
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await c.req.json<{
    items: Array<{
      goodsReceiptItemId?: number;
      purchaseOrderItemId: number;
      serialNos?: string[];
      batchNo?: string;
    }>;
  }>();

  await new ProcurementService(c.env.DB).confirmGoodsReceipt(
    receiptId,
    body.items ?? [],
    actor.id,
  );
  return c.json(success({ ok: true }, c.get('requestId')));
});

procurementRoutes.post('/goods-receipts/:id/reverse', requireModule('procurement', 'edit'), requireAdmin, async (c) => {
  const receiptId = Number(c.req.param('id'));
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, reverseGoodsReceiptSchema);
  await new ProcurementService(c.env.DB).reverseGoodsReceipt(receiptId, body, actor.id);
  return c.json(success({ ok: true }, c.get('requestId')));
});
