import { Hono } from 'hono';
import {
  auditRelationQuerySchema,
  auditEntityFilterSchema,
  createAccountRequestSchema,
  deleteAccountRequestSchema,
  archiveCenterListQuerySchema,
  patchAccountRequestSchema,
  putPermissionsRequestSchema,
  resetPasswordRequestSchema,
  contractUndoRequestSchema,
  putListColumnSettingRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { clientIp } from '../../lib/origin';
import { hashIp } from '../../lib/crypto';
import { nowUtc } from '../../lib/constants';
import { AppError } from '../../lib/errors';
import { requireAdmin, requireAuth } from '../../middleware/session';
import { requireIpPepper } from '../../lib/actor';
import { AccountRepository, type AccountRow } from '../../db/repositories/account.repository';
import { AccountService } from './account.service';
import { AuditService } from './audit.service';
import { ContractUndoService } from '../contract/contract-undo.service';
import { PaymentUndoService } from '../contract/payment-undo.service';
import { DeliveryUndoService } from '../delivery/delivery-undo.service';
import { ProcurementUndoService } from '../procurement/procurement-undo.service';
import { queryInt } from '../../lib/query';
import { JobRunRepository } from '../../db/repositories/job-run.repository';
import { dispatchCronJobs, toPublicJobRun } from '../../jobs/cron-dispatcher';
import { parseQuery } from '../../lib/parse-query';
import { ArchiveService } from './archive.service';
import { UiSettingService } from './ui-setting.service';

export const systemRoutes = new Hono<AppBindings>();

systemRoutes.use('/system/*', requireAuth);

systemRoutes.get('/system/accounts', requireAdmin, async (c) => {
  const data = await new AccountService(c.env.DB).list();
  return c.json(success(data, c.get('requestId')));
});

systemRoutes.get('/system/archive', requireAdmin, async (c) => {
  const query = parseQuery(archiveCenterListQuerySchema, {
    type: c.req.query('type') || undefined,
    q: c.req.query('q') || undefined,
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
  });
  const data = await new ArchiveService(c.env.DB).list(query);
  return c.json(success(data, c.get('requestId')));
});

systemRoutes.get('/system/ui-settings/list-columns/:listId', async (c) => {
  const listId = c.req.param('listId');
  const data = await new UiSettingService(c.env.DB).getListSetting(listId);
  return c.json(success(data, c.get('requestId')));
});

systemRoutes.put('/system/ui-settings/list-columns/:listId', requireAdmin, async (c) => {
  const listId = c.req.param('listId');
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, putListColumnSettingRequestSchema);
  const data = await new UiSettingService(c.env.DB).saveListSetting({
    actor,
    listId,
    request: body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success(data, c.get('requestId')));
  return c.json(success(data, c.get('requestId')));
});

systemRoutes.post('/system/accounts', requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, createAccountRequestSchema);
  const created = await new AccountService(c.env.DB).create({
    actor,
    username: body.username,
    displayName: body.displayName,
    temporaryPassword: body.temporaryPassword,
    isAdmin: body.isAdmin,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

systemRoutes.patch('/system/accounts/:id', requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, patchAccountRequestSchema);
  const updated = await new AccountService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    displayName: body.displayName,
    isAdmin: body.isAdmin,
    isActive: body.isActive,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success(updated, c.get('requestId')));
});

systemRoutes.delete('/system/accounts/:id', requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, deleteAccountRequestSchema);
  await new AccountService(c.env.DB).delete({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success({ deleted: true }, c.get('requestId')));
});

systemRoutes.post('/system/accounts/:id/reset-password', requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, resetPasswordRequestSchema);
  const updated = await new AccountService(c.env.DB).resetPassword({
    actor,
    id: Number(c.req.param('id')),
    temporaryPassword: body.temporaryPassword,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success(updated, c.get('requestId')));
});

systemRoutes.put('/system/accounts/:id/permissions', requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, putPermissionsRequestSchema);
  const updated = await new AccountService(c.env.DB).replacePermissions({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    permissions: body.permissions,
    contractFieldPermissions: body.contractFieldPermissions,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success(updated, c.get('requestId')));
});

systemRoutes.get('/system/job-runs', requireAdmin, async (c) => {
  const limit = queryInt(c.req.query('limit'), 20, 1, 100);
  const rows = await new JobRunRepository(c.env.DB).listRecent(limit);
  return c.json(success(rows.map(toPublicJobRun), c.get('requestId')));
});

/** Local/preview only: run scheduled jobs (E2E and integration tests). */
systemRoutes.post('/system/trigger-cron', requireAdmin, async (c) => {
  if (c.env.ENVIRONMENT === 'production') {
    throw new AppError(
      'FORBIDDEN',
      '正式环境不能手动跑定时任务。请在 Preview 环境操作，或联系系统负责人。',
    );
  }
  await dispatchCronJobs(c.env, Date.now(), {
    accountId: c.get('account')!.id,
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
    createdAt: nowUtc(),
  });
  return c.json(success({ triggered: true }, c.get('requestId')));
});

systemRoutes.get('/system/audit-logs/:id', requireAdmin, async (c) => {
  const data = await new AuditService(c.env.DB).detail(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});
systemRoutes.get('/system/audit-logs/:id/undo-preview', requireAdmin, async (c) => {
  const id = Number(c.req.param('id'));
  const source = await new AuditService(c.env.DB).detail(id);
  const data = await undoService(c.env.DB, source).preview(id, c.get('account')!.id);
  return c.json(success(data, c.get('requestId')));
});
systemRoutes.post('/system/audit-logs/:id/undo', requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
  const body = await parseJson(c.req.raw, contractUndoRequestSchema);
  const id = Number(c.req.param('id'));
  const source = await new AuditService(c.env.DB).detail(id);
  const data = await undoService(c.env.DB, source).execute(id, {
    ...body,
    actor,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  });
  return c.json(success(data, c.get('requestId')));
});
systemRoutes.get('/system/audit-logs/:id/related', requireAdmin, async (c) => {
  const query = parseQuery(auditRelationQuerySchema, {
    kind: c.req.query('kind'),
    beforeId: c.req.query('beforeId'),
    limit: c.req.query('limit'),
  });
  const data = await new AuditService(c.env.DB).related(Number(c.req.param('id')), query);
  return c.json(success(data, c.get('requestId')));
});

systemRoutes.get('/system/audit-logs', requireAdmin, async (c) => {
  const entityFilter = parseQuery(auditEntityFilterSchema, {
    entityType: c.req.query('entityType'),
    entityId: c.req.query('entityId'),
  });
  const cursorRaw = c.req.query('cursor');
  let cursorCreatedAt: string | undefined;
  let cursorId: number | undefined;
  if (cursorRaw) {
    const [createdAt, id] = cursorRaw.split('\t');
    const parsed = Number(id);
    if (createdAt && Number.isFinite(parsed)) {
      cursorCreatedAt = createdAt;
      cursorId = parsed;
    }
  }
  const data = await new AuditService(c.env.DB).list({
    ...entityFilter,
    accountId: c.req.query('accountId') ? Number(c.req.query('accountId')) : undefined,
    action: c.req.query('action') || undefined,
    from: c.req.query('from') || undefined,
    to: c.req.query('to') || undefined,
    cursorCreatedAt,
    cursorId,
    limit: queryInt(c.req.query('limit'), 20, 1, 100),
  });
  return c.json(success(data, c.get('requestId')));
});

type UndoAuditSource = { action: string; entityType: string };
function undoService(
  db: D1Database,
  source: UndoAuditSource,
): ContractUndoService | PaymentUndoService | DeliveryUndoService | ProcurementUndoService {
  if (source.action === 'payment_receipt.create' && source.entityType === 'payment_receipt')
    return new PaymentUndoService(db);
  if (source.action === 'delivery_order.created' && source.entityType === 'delivery_order')
    return new DeliveryUndoService(db);
  if (source.action === 'goods_receipt.confirm' && source.entityType === 'goods_receipt')
    return new ProcurementUndoService(db);
  return new ContractUndoService(db);
}

async function loadActor(
  db: D1Database,
  id: number | undefined,
  authenticated?: AccountRow,
): Promise<AccountRow> {
  if (!id) {
    throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
  }
  if (authenticated?.id === id) {
    return authenticated;
  }
  const row = await new AccountRepository(db).findById(id);
  if (!row) {
    throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
  }
  return row;
}
