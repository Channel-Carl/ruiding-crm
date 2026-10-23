import { Hono } from 'hono';
import {
  archivePurchaseOrderSchema,
  cancelPurchaseOrderSchema,
  createGoodsReceiptSchema,
  createPurchaseOrderSchema,
  orderPurchaseOrderSchema,
  purchaseOrderQuerySchema,
  reverseGoodsReceiptSchema,
  updatePurchaseOrderSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { requireAdmin, requireAuth, requireModule } from '../../middleware/session';
import { loadActor, requestOperationContext } from '../../lib/actor';
import { ProcurementService } from './procurement.service';

export const procurementRoutes = new Hono<AppBindings>();

procurementRoutes.use('/purchase-orders', requireAuth);
procurementRoutes.use('/purchase-orders/*', requireAuth);
procurementRoutes.use('/goods-receipts', requireAuth);
procurementRoutes.use('/goods-receipts/*', requireAuth);

// --- Purchase Orders ---

procurementRoutes.post('/purchase-orders', requireModule('procurement', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const operationContext = await requestOperationContext(
    c.req.raw,
    c.env,
    actor.id,
    c.get('requestId'),
  );
  const body = await parseJson(c.req.raw, createPurchaseOrderSchema);
  const id = await new ProcurementService(c.env.DB).createPurchaseOrder(body, operationContext);
  return c.json(
    success({ id, fieldWarnings: operationContext.fieldWarnings }, c.get('requestId')),
    201,
  );
});

procurementRoutes.put('/purchase-orders/:id', requireModule('procurement', 'edit'), async (c) => {
  const id = Number(c.req.param('id'));
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const operationContext = await requestOperationContext(
    c.req.raw,
    c.env,
    actor.id,
    c.get('requestId'),
  );
  const body = await parseJson(c.req.raw, updatePurchaseOrderSchema);
  await new ProcurementService(c.env.DB).updatePurchaseOrder(id, body, operationContext);
  return c.json(
    success({ ok: true, fieldWarnings: operationContext.fieldWarnings }, c.get('requestId')),
  );
});

procurementRoutes.get('/purchase-orders', requireModule('procurement', 'view'), async (c) => {
  const query = parseQuery(purchaseOrderQuerySchema, {
    q: c.req.query('q'),
    supplierId: c.req.query('supplierId'),
    status: c.req.query('status'),
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    includeArchived: c.req.query('includeArchived'),
  });

  const service = new ProcurementService(c.env.DB);
  const data = await service.listPurchaseOrders(query);
  return c.json(success(data, c.get('requestId')));
});

procurementRoutes.get('/purchase-orders/:id', requireModule('procurement', 'view'), async (c) => {
  const id = Number(c.req.param('id'));
  const service = new ProcurementService(c.env.DB);
  const data = await service.getPurchaseOrder(id);
  return c.json(success(data, c.get('requestId')));
});

procurementRoutes.post(
  '/purchase-orders/:id/order',
  requireModule('procurement', 'edit'),
  async (c) => {
    const id = Number(c.req.param('id'));
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, orderPurchaseOrderSchema);
    await new ProcurementService(c.env.DB).orderPurchaseOrder(
      id,
      body.orderDate ?? '',
      body.rowVersion,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
    );
    return c.json(success({ ok: true }, c.get('requestId')));
  },
);

procurementRoutes.post(
  '/purchase-orders/:id/cancel',
  requireModule('procurement', 'edit'),
  async (c) => {
    const id = Number(c.req.param('id'));
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, cancelPurchaseOrderSchema);
    await new ProcurementService(c.env.DB).cancelPurchaseOrder(
      id,
      body.reason,
      body.rowVersion,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
    );
    return c.json(success({ ok: true }, c.get('requestId')));
  },
);

procurementRoutes.post(
  '/purchase-orders/:id/close',
  requireModule('procurement', 'edit'),
  async (c) => {
    const id = Number(c.req.param('id'));
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await c.req.json<{ rowVersion: number }>();
    await new ProcurementService(c.env.DB).closePurchaseOrder(
      id,
      body.rowVersion,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
    );
    return c.json(success({ ok: true }, c.get('requestId')));
  },
);

procurementRoutes.post(
  '/purchase-orders/:id/archive',
  requireModule('procurement', 'archive'),
  async (c) => {
    const id = Number(c.req.param('id'));
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, archivePurchaseOrderSchema);
    const data = await new ProcurementService(c.env.DB).archivePurchaseOrder(
      id,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
      body.rowVersion,
      false,
      body.reason,
    );
    return c.json(success(data, c.get('requestId')));
  },
);

procurementRoutes.post(
  '/purchase-orders/:id/restore',
  requireModule('procurement', 'archive'),
  async (c) => {
    const id = Number(c.req.param('id'));
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, archivePurchaseOrderSchema);
    const data = await new ProcurementService(c.env.DB).archivePurchaseOrder(
      id,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
      body.rowVersion,
      true,
      body.reason,
    );
    return c.json(success(data, c.get('requestId')));
  },
);

// --- Goods Receipts ---

procurementRoutes.post('/goods-receipts', requireModule('procurement', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createGoodsReceiptSchema);
  const id = await new ProcurementService(c.env.DB).createGoodsReceipt(
    body,
    await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
  );
  return c.json(success({ id }, c.get('requestId')), 201);
});

procurementRoutes.post(
  '/goods-receipts/:id/confirm',
  requireModule('procurement', 'edit'),
  async (c) => {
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
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
    );
    return c.json(success({ ok: true }, c.get('requestId')));
  },
);

procurementRoutes.post(
  '/goods-receipts/:id/reverse',
  requireModule('procurement', 'edit'),
  requireAdmin,
  async (c) => {
    const receiptId = Number(c.req.param('id'));
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const body = await parseJson(c.req.raw, reverseGoodsReceiptSchema);
    await new ProcurementService(c.env.DB).reverseGoodsReceipt(
      receiptId,
      body,
      await requestOperationContext(c.req.raw, c.env, actor.id, c.get('requestId')),
    );
    return c.json(success({ ok: true }, c.get('requestId')));
  },
);
