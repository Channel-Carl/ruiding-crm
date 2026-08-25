import { Hono } from 'hono';
import {
  createAccountRequestSchema,
  patchAccountRequestSchema,
  putPermissionsRequestSchema,
  resetPasswordRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { clientIp } from '../../lib/origin';
import { hashIp } from '../../lib/crypto';
import { nowUtc } from '../../lib/constants';
import { AppError } from '../../lib/errors';
import { requireAdmin, requireAuth, requireModule } from '../../middleware/session';
import { AccountRepository, type AccountRow } from '../../db/repositories/account.repository';
import { AccountService } from './account.service';
import { AuditService } from './audit.service';
import { queryInt } from '../../lib/query';
import { JobRunRepository } from '../../db/repositories/job-run.repository';
import { dispatchCronJobs, toPublicJobRun } from '../../jobs/cron-dispatcher';

export const systemRoutes = new Hono<AppBindings>();

systemRoutes.use('/system/*', requireAuth);

systemRoutes.get('/system/accounts', requireModule('system', 'view'), async (c) => {
  const data = await new AccountService(c.env.DB).list();
  return c.json(success(data, c.get('requestId')));
});

systemRoutes.post('/system/accounts', requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, createAccountRequestSchema);
  const created = await new AccountService(c.env.DB).create({
    actor,
    username: body.username,
    displayName: body.displayName,
    temporaryPassword: body.temporaryPassword,
    isAdmin: body.isAdmin,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), c.env.IP_HASH_PEPPER ?? 'local-ip-pepper'),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

systemRoutes.patch('/system/accounts/:id', requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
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
    ipHash: await hashIp(clientIp(c.req.raw), c.env.IP_HASH_PEPPER ?? 'local-ip-pepper'),
  });
  return c.json(success(updated, c.get('requestId')));
});

systemRoutes.post('/system/accounts/:id/reset-password', requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, resetPasswordRequestSchema);
  const updated = await new AccountService(c.env.DB).resetPassword({
    actor,
    id: Number(c.req.param('id')),
    temporaryPassword: body.temporaryPassword,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), c.env.IP_HASH_PEPPER ?? 'local-ip-pepper'),
  });
  return c.json(success(updated, c.get('requestId')));
});

systemRoutes.put('/system/accounts/:id/permissions', requireAdmin, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, putPermissionsRequestSchema);
  const updated = await new AccountService(c.env.DB).replacePermissions({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    permissions: body.permissions,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), c.env.IP_HASH_PEPPER ?? 'local-ip-pepper'),
  });
  return c.json(success(updated, c.get('requestId')));
});

systemRoutes.get('/system/job-runs', requireModule('system', 'view'), async (c) => {
  const limit = queryInt(c.req.query('limit'), 20, 1, 100);
  const rows = await new JobRunRepository(c.env.DB).listRecent(limit);
  return c.json(success(rows.map(toPublicJobRun), c.get('requestId')));
});

/** Local/preview only: run scheduled jobs (E2E and integration tests). */
systemRoutes.post('/system/trigger-cron', requireAdmin, async (c) => {
  if (c.env.ENVIRONMENT === 'production') {
    throw new AppError('FORBIDDEN', '生产环境不可手动触发定时任务');
  }
  await dispatchCronJobs(c.env, Date.now());
  return c.json(success({ triggered: true }, c.get('requestId')));
});

systemRoutes.get('/system/audit-logs', requireModule('system', 'view'), async (c) => {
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
    entityType: c.req.query('entityType') || undefined,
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

async function loadActor(db: D1Database, id: number | undefined): Promise<AccountRow> {
  if (!id) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }
  const row = await new AccountRepository(db).findById(id);
  if (!row) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }
  return row;
}
