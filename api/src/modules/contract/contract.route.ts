import { Hono, type Context } from 'hono';
import {
  archiveContractRequestSchema,
  cancelContractRequestSchema,
  completeContractRequestSchema,
  contractListQuerySchema,
  contractReceivablesQuerySchema,
  createContractRequestSchema,
  linkContractItemProductRequestSchema,
  patchDraftContractRequestSchema,
  putContractItemsRequestSchema,
  putContractOpportunitiesRequestSchema,
  putContractPartiesRequestSchema,
  signContractRequestSchema,
  updateContractWarrantyRequestSchema,
  updateContractItemDeliveryDateSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { nowUtc } from '../../lib/constants';
import { AppError } from '../../lib/errors';
import { loadActor, requestIpHash } from '../../lib/actor';
import {
  loadContractFieldAccess,
  requireAuth,
  requireContractField,
  requireModule,
  type ContractFieldAccess,
} from '../../middleware/session';
import { ContractService } from './contract.service';
import { ContractMarginService } from './contract-margin.service';
import {
  redactContractData,
  redactReceivableList,
  redactReceivableSummary,
} from './contract-redaction';

export const contractRoutes = new Hono<AppBindings>();
const view = requireModule('contract', 'view');
const edit = requireModule('contract', 'edit');
const archive = requireModule('contract', 'archive');
const paymentView = requireModule('payment', 'view');
const amountField = requireContractField('amount');
const paymentStatusField = requireContractField('paymentStatus');

async function fieldAccess(c: Context<AppBindings>): Promise<ContractFieldAccess> {
  return loadContractFieldAccess(c.env.DB, c.get('account'));
}

async function visibleContract<T>(c: Context<AppBindings>, data: T): Promise<T> {
  return redactContractData(data, await fieldAccess(c));
}

function listQuery(c: { req: { query: (key: string) => string | undefined } }) {
  return parseQuery(contractListQuerySchema, {
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    organizationUnitId: c.req.query('organizationUnitId'),
    opportunityId: c.req.query('opportunityId'),
    endUserOrganizationId: c.req.query('endUserOrganizationId'),
    ownerAccountId: c.req.query('ownerAccountId'),
    status: c.req.query('status') || undefined,
    signDateFrom: c.req.query('signDateFrom') || undefined,
    signDateTo: c.req.query('signDateTo') || undefined,
    hasOverdue: (c.req.query('hasOverdue') || undefined) as 'true' | 'false' | undefined,
    archived: (c.req.query('archived') || undefined) as 'true' | 'false' | undefined,
    sort: c.req.query('sort') || undefined,
  });
}

contractRoutes.get('/contracts', requireAuth, view, async (c) => {
  const query = listQuery(c);
  const access = await fieldAccess(c);
  if (!access.amount && query.sort === 'amountCents') {
    query.sort = undefined;
  }
  const data = await new ContractService(c.env.DB).list({
    ...query,
    hasOverdue: access.paymentStatus && query.hasOverdue === true,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    sort: query.sort,
    includeBuyer: access.buyer,
    nowIso: nowUtc(),
  });
  return c.json(success(redactContractData(data, access), c.get('requestId')));
});

contractRoutes.get('/contracts/stats', requireAuth, view, async (c) => {
  const data = await new ContractService(c.env.DB).stats(nowUtc());
  return c.json(success(await visibleContract(c, data), c.get('requestId')));
});

contractRoutes.get('/contracts/receivables', requireAuth, paymentView, async (c) => {
  const query = parseQuery(contractReceivablesQuerySchema, {
    planOverdueDays: c.req.query('planOverdueDays'),
    deliveredUnpaidDays: c.req.query('deliveredUnpaidDays'),
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    outstandingOnly: (c.req.query('outstandingOnly') || undefined) as 'true' | 'false' | undefined,
  });
  const access = await fieldAccess(c);
  const data = await new ContractService(c.env.DB).listReceivables({
    ...query,
    nowIso: nowUtc(),
    includeClues: access.amount,
    outstandingOnly: access.amount ? query.outstandingOnly : false,
    orderByOutstanding: access.amount,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    includeBuyer: access.buyer,
  });
  return c.json(success(redactReceivableList(data, access), c.get('requestId')));
});

contractRoutes.get('/contracts/receivables/summary', requireAuth, paymentView, async (c) => {
  const access = await fieldAccess(c);
  const data = await new ContractService(c.env.DB).receivableSummary(nowUtc());
  return c.json(success(redactReceivableSummary(data, access), c.get('requestId')));
});

contractRoutes.get(
  '/contracts/:id/completion-check',
  requireAuth,
  edit,
  paymentStatusField,
  async (c) => {
    const data = await new ContractService(c.env.DB).completionCheck(Number(c.req.param('id')));
    return c.json(success(await visibleContract(c, data), c.get('requestId')));
  },
);

contractRoutes.post('/contracts', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createContractRequestSchema);
  const access = await fieldAccess(c);
  if (body.amountCents !== undefined && !access.amount) {
    throw new AppError('FORBIDDEN', '没有合同额权限。请联系管理员开通后再试。');
  }
  if (body.actualAmountCents !== undefined && !access.actualAmount) {
    throw new AppError('FORBIDDEN', '没有实际合同额权限。请联系管理员开通后再试。');
  }
  const created = await new ContractService(c.env.DB).create({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(redactContractData(created, access), c.get('requestId')), 201);
});

contractRoutes.get(
  '/contracts/:id/margin',
  requireAuth,
  view,
  requireContractField('actualAmount'),
  requireModule('procurement', 'view'),
  async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id) || id <= 0)
      throw new AppError('VALIDATION_ERROR', '合同编号无效');
    return c.json(success(await new ContractMarginService(c.env.DB).get(id), c.get('requestId')));
  },
);

contractRoutes.get('/contracts/:id', requireAuth, view, async (c) => {
  const data = await new ContractService(c.env.DB).get(Number(c.req.param('id')));
  return c.json(success(await visibleContract(c, data), c.get('requestId')));
});

contractRoutes.patch('/contracts/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, patchDraftContractRequestSchema);
  const access = await fieldAccess(c);
  if (body.amountCents !== undefined && !access.amount) {
    throw new AppError('FORBIDDEN', '没有合同额权限。请联系管理员开通后再试。');
  }
  if (body.actualAmountCents !== undefined && !access.actualAmount) {
    throw new AppError('FORBIDDEN', '没有实际合同额权限。请联系管理员开通后再试。');
  }
  const updated = await new ContractService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(redactContractData(updated, access), c.get('requestId')));
});

contractRoutes.put('/contracts/:id/opportunities', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, putContractOpportunitiesRequestSchema);
  const updated = await new ContractService(c.env.DB).replaceOpportunities({
    actor,
    id: Number(c.req.param('id')),
    opportunityIds: body.opportunityIds,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(await visibleContract(c, updated), c.get('requestId')));
});

contractRoutes.put('/contracts/:id/parties', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, putContractPartiesRequestSchema);
  const access = await fieldAccess(c);
  if (!access.buyer && body.parties.some((party) => party.role === 'buyer')) {
    throw new AppError('FORBIDDEN', '没有合同甲方权限。请联系管理员开通后再试。');
  }
  const service = new ContractService(c.env.DB);
  const existingBuyer = access.buyer
    ? []
    : (await service.get(Number(c.req.param('id')))).parties.filter(
        (party) => party.role === 'buyer',
      );
  const updated = await service.replaceParties({
    actor,
    id: Number(c.req.param('id')),
    parties: [...existingBuyer, ...body.parties],
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(redactContractData(updated, access), c.get('requestId')));
});

contractRoutes.put('/contracts/:id/items', requireAuth, edit, amountField, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, putContractItemsRequestSchema);
  const updated = await new ContractService(c.env.DB).replaceItems({
    actor,
    id: Number(c.req.param('id')),
    items: body.items,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(await visibleContract(c, updated), c.get('requestId')));
});

/** 已签署合同：只补产品关联，不改金额与数量（合同编辑权即可操作）。 */
contractRoutes.post('/contracts/:id/items/:itemId/link-product', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, linkContractItemProductRequestSchema);
  const updated = await new ContractService(c.env.DB).linkItemProduct({
    actor,
    id: Number(c.req.param('id')),
    itemId: Number(c.req.param('itemId')),
    productId: body.productId,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(await visibleContract(c, updated), c.get('requestId')));
});

contractRoutes.put('/contracts/:id/items/:itemId/delivery-date', requireAuth, edit, async (c) => {
  const id = Number(c.req.param('id'));
  const itemId = Number(c.req.param('itemId'));
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(itemId) || itemId <= 0) {
    throw new AppError('VALIDATION_ERROR', '合同或产品明细编号无效。');
  }
  const body = await parseJson(c.req.raw, updateContractItemDeliveryDateSchema);
  const updated = await new ContractService(c.env.DB).updateItemDeliveryDate({
    ...body,
    actor: await loadActor(c.env.DB, c.get('account')?.id, c.get('actor')),
    id,
    itemId,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(await visibleContract(c, updated), c.get('requestId')));
});

contractRoutes.put('/contracts/:id/warranty', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, updateContractWarrantyRequestSchema);
  const updated = await new ContractService(c.env.DB).updateWarranty({
    actor,
    id: Number(c.req.param('id')),
    warrantyStart: body.warrantyStart,
    warrantyEnd: body.warrantyEnd,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(await visibleContract(c, updated), c.get('requestId')));
});

contractRoutes.put('/contracts/:id/shipments', requireAuth, edit, async () => {
  throw new AppError(
    'DELIVERY_DISPATCH_CONFLICT',
    '旧版发货整组覆盖接口已停用，请使用统一发货记录入口',
  );
});

contractRoutes.post('/contracts/:id/sign', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, signContractRequestSchema);
  const updated = await new ContractService(c.env.DB).sign({
    actor,
    id: Number(c.req.param('id')),
    signDate: body.signDate,
    effectiveDate: body.effectiveDate ?? null,
    markLinkedOpportunitiesWon: body.markLinkedOpportunitiesWon,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(await visibleContract(c, updated), c.get('requestId')));
});

contractRoutes.post('/contracts/:id/start-performance', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, completeContractRequestSchema.pick({ rowVersion: true }));
  const updated = await new ContractService(c.env.DB).startPerformance({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(await visibleContract(c, updated), c.get('requestId')));
});

contractRoutes.post('/contracts/:id/complete', requireAuth, edit, paymentStatusField, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, completeContractRequestSchema);
  const updated = await new ContractService(c.env.DB).complete({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    completionNote: body.completionNote,
    overrideUnmetConditions: body.overrideUnmetConditions,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(await visibleContract(c, updated), c.get('requestId')));
});

contractRoutes.post('/contracts/:id/cancel', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, cancelContractRequestSchema);
  const updated = await new ContractService(c.env.DB).cancel({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    reason: body.reason,
    forceWithOutstandingFinancialRecords: body.forceWithOutstandingFinancialRecords,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(await visibleContract(c, updated), c.get('requestId')));
});

contractRoutes.post('/contracts/:id/archive', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, archiveContractRequestSchema);
  const updated = await new ContractService(c.env.DB).archive({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    restore: false,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(await visibleContract(c, updated), c.get('requestId')));
});

contractRoutes.post('/contracts/:id/restore', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, archiveContractRequestSchema);
  const updated = await new ContractService(c.env.DB).archive({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    restore: true,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(await visibleContract(c, updated), c.get('requestId')));
});
