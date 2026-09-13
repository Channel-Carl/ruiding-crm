import { Hono } from 'hono';
import {
  allocateCostSchema,
  completeSalesReturnSchema,
  confirmCostSchema,
  createCostComponentSchema,
  createInventoryAdjustmentSchema,
  createOpeningBalanceSchema,
  createPurchaseReturnSchema,
  createSalesReturnSchema,
  inspectSalesReturnSchema,
  queryInventoryAdjustmentSchema,
  queryOpeningBalanceSchema,
  queryPurchaseReturnSchema,
  querySalesReturnSchema,
  shipPurchaseReturnSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { loadActor } from '../../lib/actor';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import {
  hasModulePermission,
  requireAdmin,
  requireAuth,
  requireModule,
} from '../../middleware/session';
import { ReturnsCostsService } from './returns-costs.service';

export const returnsCostsRoutes = new Hono<AppBindings>();

returnsCostsRoutes.use('/sales-returns', requireAuth);
returnsCostsRoutes.use('/sales-returns/*', requireAuth);
returnsCostsRoutes.use('/purchase-returns', requireAuth);
returnsCostsRoutes.use('/purchase-returns/*', requireAuth);
returnsCostsRoutes.use('/inventory-adjustments', requireAuth);
returnsCostsRoutes.use('/inventory-adjustments/*', requireAuth);
returnsCostsRoutes.use('/inventory/opening-balances', requireAuth);
returnsCostsRoutes.use('/inventory/opening-balances/*', requireAuth);
returnsCostsRoutes.use('/supply-costs', requireAuth);
returnsCostsRoutes.use('/supply-costs/*', requireAuth);

// ----------------- 1. 销售退回 -----------------
returnsCostsRoutes.get('/sales-returns', requireModule('delivery', 'view'), async (c) => {
  const query = parseQuery(querySalesReturnSchema, {
    contractId: c.req.query('contractId'),
    status: c.req.query('status'),
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
  });
  const data = await new ReturnsCostsService(c.env.DB).listSalesReturns(query);
  return c.json(success(data, c.get('requestId')));
});

returnsCostsRoutes.get('/sales-returns/:id', requireModule('delivery', 'view'), async (c) => {
  const id = Number(c.req.param('id'));
  const data = await new ReturnsCostsService(c.env.DB).getSalesReturnDetail(id);
  return c.json(success(data, c.get('requestId')));
});

returnsCostsRoutes.post('/sales-returns', requireModule('delivery', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createSalesReturnSchema);
  const data = await new ReturnsCostsService(c.env.DB).createSalesReturn(body, actor.id);
  return c.json(success(data, c.get('requestId')), 201);
});

returnsCostsRoutes.post('/sales-returns/:id/receive', requireModule('delivery', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const id = Number(c.req.param('id'));
  await new ReturnsCostsService(c.env.DB).receiveSalesReturn(id, actor.id);
  return c.json(success({ ok: true }, c.get('requestId')));
});

returnsCostsRoutes.post('/sales-returns/:id/inspect', requireModule('delivery', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const id = Number(c.req.param('id'));
  const body = await parseJson(c.req.raw, inspectSalesReturnSchema);
  await new ReturnsCostsService(c.env.DB).inspectSalesReturn(id, body, actor.id);
  return c.json(success({ ok: true }, c.get('requestId')));
});

returnsCostsRoutes.post('/sales-returns/:id/complete', requireModule('delivery', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const id = Number(c.req.param('id'));
  const body = await parseJson(c.req.raw, completeSalesReturnSchema);
  await new ReturnsCostsService(c.env.DB).completeSalesReturn(id, body, actor.id);
  return c.json(success({ ok: true }, c.get('requestId')));
});

// ----------------- 2. 采购退货 -----------------
returnsCostsRoutes.get('/purchase-returns', requireModule('procurement', 'view'), async (c) => {
  const query = parseQuery(queryPurchaseReturnSchema, {
    supplierId: c.req.query('supplierId'),
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
  });
  const data = await new ReturnsCostsService(c.env.DB).listPurchaseReturns(query);
  return c.json(success(data, c.get('requestId')));
});

returnsCostsRoutes.get('/purchase-returns/:id', requireModule('procurement', 'view'), async (c) => {
  const id = Number(c.req.param('id'));
  const includeCosts = await hasModulePermission(c.env.DB, c.get('account'), 'supply_cost', 'view');
  const data = await new ReturnsCostsService(c.env.DB).getPurchaseReturnDetail(id, includeCosts);
  return c.json(success(data, c.get('requestId')));
});

returnsCostsRoutes.post('/purchase-returns', requireModule('procurement', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createPurchaseReturnSchema);
  const data = await new ReturnsCostsService(c.env.DB).createPurchaseReturn(body, actor.id);
  return c.json(success(data, c.get('requestId')), 201);
});

returnsCostsRoutes.post('/purchase-returns/:id/ship', requireModule('procurement', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const id = Number(c.req.param('id'));
  const body = await parseJson(c.req.raw, shipPurchaseReturnSchema);
  await new ReturnsCostsService(c.env.DB).shipPurchaseReturn(id, body, actor.id);
  return c.json(success({ ok: true }, c.get('requestId')));
});

// ----------------- 3. 管理员库存调整 -----------------
returnsCostsRoutes.get('/inventory-adjustments', requireModule('inventory', 'view'), async (c) => {
  const query = parseQuery(queryInventoryAdjustmentSchema, {
    adjustmentType: c.req.query('adjustmentType'),
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
  });
  const data = await new ReturnsCostsService(c.env.DB).listInventoryAdjustments(query);
  return c.json(success(data, c.get('requestId')));
});

returnsCostsRoutes.post('/inventory-adjustments', requireModule('inventory', 'edit'), requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createInventoryAdjustmentSchema);
  const data = await new ReturnsCostsService(c.env.DB).createInventoryAdjustment(body, actor.id);
  return c.json(success(data, c.get('requestId')), 201);
});

// ----------------- 4. 期初库存登记 -----------------
returnsCostsRoutes.get('/inventory/opening-balances', requireModule('inventory', 'view'), async (c) => {
  const query = parseQuery(queryOpeningBalanceSchema, {
    productId: c.req.query('productId'),
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
  });
  const includeCosts = await hasModulePermission(c.env.DB, c.get('account'), 'supply_cost', 'view');
  const data = await new ReturnsCostsService(c.env.DB).listOpeningBalances(query, includeCosts);
  return c.json(success(data, c.get('requestId')));
});

returnsCostsRoutes.post('/inventory/opening-balances', requireModule('inventory', 'edit'), requireModule('supply_cost', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createOpeningBalanceSchema);
  const data = await new ReturnsCostsService(c.env.DB).createOpeningBalance(body, actor.id);
  return c.json(success(data, c.get('requestId')), 201);
});

returnsCostsRoutes.post('/inventory/opening-balances/:id/confirm', requireModule('inventory', 'edit'), requireModule('supply_cost', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const id = Number(c.req.param('id'));
  await new ReturnsCostsService(c.env.DB).confirmOpeningBalance(id, actor.id);
  return c.json(success({ ok: true }, c.get('requestId')));
});

// ----------------- 5. 成本管理与分摊 -----------------
returnsCostsRoutes.get('/supply-costs/components', requireModule('supply_cost', 'view'), async (c) => {
  const poId = c.req.query('purchaseOrderId') ? Number(c.req.query('purchaseOrderId')) : undefined;
  const grId = c.req.query('goodsReceiptId') ? Number(c.req.query('goodsReceiptId')) : undefined;
  const doId = c.req.query('deliveryOrderId') ? Number(c.req.query('deliveryOrderId')) : undefined;
  const data = await new ReturnsCostsService(c.env.DB).listCostComponents(poId, grId, doId);
  return c.json(success(data, c.get('requestId')));
});

returnsCostsRoutes.post('/supply-costs/components', requireModule('supply_cost', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createCostComponentSchema);
  const data = await new ReturnsCostsService(c.env.DB).createCostComponent(body, actor.id);
  return c.json(success(data, c.get('requestId')), 201);
});

returnsCostsRoutes.get('/supply-costs/allocation-versions', requireModule('supply_cost', 'view'), async (c) => {
  const costComponentId = Number(c.req.query('costComponentId'));
  const data = await new ReturnsCostsService(c.env.DB).listCostAllocations(costComponentId);
  return c.json(success(data, c.get('requestId')));
});

returnsCostsRoutes.post('/supply-costs/allocation-versions', requireModule('supply_cost', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, allocateCostSchema);
  const data = await new ReturnsCostsService(c.env.DB).createCostAllocation(body, actor.id);
  return c.json(success(data, c.get('requestId')), 201);
});

returnsCostsRoutes.post('/supply-costs/confirmations', requireModule('supply_cost', 'edit'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, confirmCostSchema);
  const data = await new ReturnsCostsService(c.env.DB).recordCostConfirmation(body, actor.id);
  return c.json(success(data, c.get('requestId')), 201);
});
