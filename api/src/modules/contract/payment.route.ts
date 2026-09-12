import { Hono, type Context } from 'hono';
import {
  cancelInstallmentRequestSchema,
  createReceiptRequestSchema,
  patchInstallmentRequestSchema,
  paymentsLedgerQuerySchema,
  putInstallmentsRequestSchema,
  restoreInstallmentRequestSchema,
  reverseReceiptRequestSchema,
  voidReceiptRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { loadContractFieldAccess, requireAuth, requireModule } from '../../middleware/session';
import { redactInstallmentAmounts } from './contract-redaction';
import { PaymentService } from './payment.service';

export const paymentRoutes = new Hono<AppBindings>();
const edit = requireModule('payment', 'edit');
const view = requireModule('payment', 'view');

function fieldAccess(c: Context<AppBindings>) {
  return loadContractFieldAccess(c.env.DB, c.get('account'));
}

paymentRoutes.get('/contracts/:contractId/payment-installments', requireAuth, view, async (c) => {
  const access = await fieldAccess(c);
  const data = await new PaymentService(c.env.DB).listInstallments(
    Number(c.req.param('contractId')),
    nowUtc(),
  );
  return c.json(
    success({ ...data, items: data.items.map((item) => redactInstallmentAmounts(item, access)) }, c.get('requestId')),
  );
});

paymentRoutes.get('/contracts/:contractId/payment-feed', requireAuth, view, async (c) => {
  const access = await fieldAccess(c);
  const data = await new PaymentService(c.env.DB).contractPaymentFeed(
    Number(c.req.param('contractId')),
    nowUtc(),
  );
  return c.json(
    success(
      { ...data, installments: data.installments.map((item) => redactInstallmentAmounts(item, access)) },
      c.get('requestId'),
    ),
  );
});

paymentRoutes.get('/payment-installments/:id', requireAuth, view, async (c) => {
  const access = await fieldAccess(c);
  const data = await new PaymentService(c.env.DB).getInstallment(
    Number(c.req.param('id')),
    nowUtc(),
  );
  return c.json(success(redactInstallmentAmounts(data, access), c.get('requestId')));
});

paymentRoutes.post(
  '/contracts/:contractId/payment-installments/default',
  requireAuth,
  edit,
  async (c) => {
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const updated = await new PaymentService(c.env.DB).ensureDefaultPlan({
      actor,
      contractId: Number(c.req.param('contractId')),
      now: nowUtc(),
      requestId: c.get('requestId'),
      ipHash: await requestIpHash(c.req.raw, c.env),
    });
    return c.json(success(updated, c.get('requestId')));
  },
);

paymentRoutes.put('/contracts/:contractId/payment-installments', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, putInstallmentsRequestSchema);
  const updated = await new PaymentService(c.env.DB).replacePlan({
    actor,
    contractId: Number(c.req.param('contractId')),
    items: body.items,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

paymentRoutes.patch('/payment-installments/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, patchInstallmentRequestSchema);
  const updated = await new PaymentService(c.env.DB).adjustDueDate({
    actor,
    installmentId: Number(c.req.param('id')),
    dueDate: body.dueDate,
    reason: body.reason,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

paymentRoutes.post('/payment-installments/:id/cancel', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, cancelInstallmentRequestSchema);
  const updated = await new PaymentService(c.env.DB).cancelInstallment({
    actor,
    installmentId: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

paymentRoutes.post('/payment-installments/:id/restore', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, restoreInstallmentRequestSchema);
  const updated = await new PaymentService(c.env.DB).restoreInstallment({
    actor,
    installmentId: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

paymentRoutes.get('/payment-installments/:id/receipts', requireAuth, view, async (c) => {
  const access = await fieldAccess(c);
  const data = await new PaymentService(c.env.DB).listReceipts(Number(c.req.param('id')), nowUtc());
  return c.json(
    success({ ...data, installment: redactInstallmentAmounts(data.installment, access) }, c.get('requestId')),
  );
});

paymentRoutes.post('/payment-installments/:id/receipts', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createReceiptRequestSchema);
  const created = await new PaymentService(c.env.DB).registerReceipt({
    actor,
    installmentId: Number(c.req.param('id')),
    receivedDate: body.receivedDate,
    amountCents: body.amountCents,
    method: body.method,
    referenceNo: body.referenceNo ?? null,
    remark: body.remark ?? null,
    idempotencyKey: body.idempotencyKey,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

paymentRoutes.post('/payment-receipts/:id/void', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, voidReceiptRequestSchema);
  const updated = await new PaymentService(c.env.DB).voidReceipt({
    actor,
    receiptId: Number(c.req.param('id')),
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

paymentRoutes.post('/payment-receipts/:id/reverse', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, reverseReceiptRequestSchema);
  const created = await new PaymentService(c.env.DB).reverseReceipt({
    actor,
    receiptId: Number(c.req.param('id')),
    receivedDate: body.receivedDate,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

function ledgerQuery(c: { req: { query: (key: string) => string | undefined } }) {
  return parseQuery(paymentsLedgerQuerySchema, {
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    contractNo: c.req.query('contractNo') || undefined,
    organizationUnitId: c.req.query('organizationUnitId'),
    ownerAccountId: c.req.query('ownerAccountId'),
    status: c.req.query('status') || undefined,
    dueFrom: c.req.query('dueFrom') || undefined,
    dueTo: c.req.query('dueTo') || undefined,
    receivedFrom: c.req.query('receivedFrom') || undefined,
    receivedTo: c.req.query('receivedTo') || undefined,
  });
}

paymentRoutes.get('/payments/ledger', requireAuth, view, async (c) => {
  const query = ledgerQuery(c);
  const access = await fieldAccess(c);
  const data = await new PaymentService(c.env.DB).ledger({
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    nowIso: nowUtc(),
  });
  return c.json(
    success({ ...data, items: data.items.map((item) => redactInstallmentAmounts(item, access)) }, c.get('requestId')),
  );
});

paymentRoutes.get('/payments/overdue', requireAuth, view, async (c) => {
  const access = await fieldAccess(c);
  const data = await new PaymentService(c.env.DB).ledger({
    status: 'overdue',
    page: 1,
    pageSize: 100,
    nowIso: nowUtc(),
  });
  return c.json(
    success({ ...data, items: data.items.map((item) => redactInstallmentAmounts(item, access)) }, c.get('requestId')),
  );
});
