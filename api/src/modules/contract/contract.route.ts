import { Hono } from 'hono';
import {
  archiveContractRequestSchema,
  cancelContractRequestSchema,
  completeContractRequestSchema,
  contractListQuerySchema,
  contractReceivablesQuerySchema,
  createContractRequestSchema,
  patchContractRequestSchema,
  putContractItemsRequestSchema,
  putContractOpportunitiesRequestSchema,
  putContractPartiesRequestSchema,
  putContractShipmentsRequestSchema,
  signContractRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { requireAuth, requireModule } from '../../middleware/session';
import { ContractService } from './contract.service';

export const contractRoutes = new Hono<AppBindings>();
const view = requireModule('contract', 'view');
const edit = requireModule('contract', 'edit');
const archive = requireModule('contract', 'archive');

function listQuery(c: { req: { query: (key: string) => string | undefined } }) {
  return contractListQuerySchema.parse({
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
  });
}

contractRoutes.get('/contracts', requireAuth, view, async (c) => {
  const query = listQuery(c);
  const data = await new ContractService(c.env.DB).list({
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    sort: c.req.query('sort') || undefined,
  });
  return c.json(success(data, c.get('requestId')));
});

contractRoutes.get('/contracts/stats', requireAuth, view, async (c) => {
  const data = await new ContractService(c.env.DB).stats(nowUtc());
  return c.json(success(data, c.get('requestId')));
});

contractRoutes.get('/contracts/receivables', requireAuth, view, async (c) => {
  const query = contractReceivablesQuerySchema.parse({
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    outstandingOnly: (c.req.query('outstandingOnly') || undefined) as 'true' | 'false' | undefined,
  });
  const data = await new ContractService(c.env.DB).listReceivables({
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
  });
  return c.json(success(data, c.get('requestId')));
});

contractRoutes.post('/contracts', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, createContractRequestSchema);
  const created = await new ContractService(c.env.DB).create({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

contractRoutes.get('/contracts/:id', requireAuth, view, async (c) => {
  const data = await new ContractService(c.env.DB).get(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});

contractRoutes.patch('/contracts/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, patchContractRequestSchema);
  const updated = await new ContractService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

contractRoutes.put('/contracts/:id/opportunities', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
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
  return c.json(success(updated, c.get('requestId')));
});

contractRoutes.put('/contracts/:id/parties', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, putContractPartiesRequestSchema);
  const updated = await new ContractService(c.env.DB).replaceParties({
    actor,
    id: Number(c.req.param('id')),
    parties: body.parties,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

contractRoutes.put('/contracts/:id/items', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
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
  return c.json(success(updated, c.get('requestId')));
});

contractRoutes.put('/contracts/:id/shipments', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, putContractShipmentsRequestSchema);
  const updated = await new ContractService(c.env.DB).replaceShipments({
    actor,
    id: Number(c.req.param('id')),
    items: body.items,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

contractRoutes.post('/contracts/:id/sign', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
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
  return c.json(success(updated, c.get('requestId')));
});

contractRoutes.post('/contracts/:id/start-performance', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, completeContractRequestSchema.pick({ rowVersion: true }));
  const updated = await new ContractService(c.env.DB).startPerformance({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

contractRoutes.post('/contracts/:id/complete', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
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
  return c.json(success(updated, c.get('requestId')));
});

contractRoutes.post('/contracts/:id/cancel', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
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
  return c.json(success(updated, c.get('requestId')));
});

contractRoutes.post('/contracts/:id/archive', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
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
  return c.json(success(updated, c.get('requestId')));
});

contractRoutes.post('/contracts/:id/restore', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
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
  return c.json(success(updated, c.get('requestId')));
});
