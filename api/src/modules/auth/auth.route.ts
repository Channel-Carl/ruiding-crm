import { Hono } from 'hono';
import {
  changePasswordRequestSchema,
  loginRequestSchema,
  setupAdminRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { clientIp } from '../../lib/origin';
import { hashIp } from '../../lib/crypto';
import { nowUtc } from '../../lib/constants';
import { AppError } from '../../lib/errors';
import { requireAuth } from '../../middleware/session';
import { SetupService } from './setup.service';
import { AuthService, clearSessionCookie } from './auth.service';
import { AccountRepository } from '../../db/repositories/account.repository';
import { toPublicAccount } from './account-public';

export const authRoutes = new Hono<AppBindings>();

authRoutes.get('/setup/status', async (c) => {
  const data = await new SetupService(c.env.DB).status();
  return c.json(success(data, c.get('requestId')));
});

authRoutes.post('/setup/admin', async (c) => {
  const body = await parseJson(c.req.raw, setupAdminRequestSchema);
  const token = c.req.header('X-Bootstrap-Token') ?? undefined;
  const created = await new SetupService(c.env.DB).createAdmin({
    username: body.username,
    displayName: body.displayName,
    password: body.password,
    bootstrapToken: token,
    expectedToken: c.env.BOOTSTRAP_TOKEN,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), c.env.IP_HASH_PEPPER ?? 'local-ip-pepper'),
  });
  return c.json(success({ id: created.id }, c.get('requestId')), 201);
});

authRoutes.post('/auth/login', async (c) => {
  const body = await parseJson(c.req.raw, loginRequestSchema);
  const result = await new AuthService(c.env.DB).login({
    username: body.username,
    password: body.password,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ip: clientIp(c.req.raw),
    pepper: c.env.IP_HASH_PEPPER ?? 'local-ip-pepper',
  });
  c.header('Set-Cookie', result.cookie);
  const permissions = await new AccountRepository(c.env.DB).permissions(result.account.id);
  return c.json(success(toPublicAccount(result.account, permissions), c.get('requestId')));
});

authRoutes.post('/auth/logout', requireAuth, async (c) => {
  const account = c.get('account');
  const sessionId = c.get('sessionId');
  if (!account || !sessionId) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }
  await new AuthService(c.env.DB).logout({
    sessionId,
    accountId: account.id,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), c.env.IP_HASH_PEPPER ?? 'local-ip-pepper'),
  });
  c.header('Set-Cookie', clearSessionCookie());
  return c.json(success({ ok: true }, c.get('requestId')));
});

authRoutes.get('/auth/me', requireAuth, async (c) => {
  const account = c.get('account');
  if (!account) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }
  const data = await new AuthService(c.env.DB).me(account.id);
  return c.json(success(data, c.get('requestId')));
});

authRoutes.post('/auth/change-password', requireAuth, async (c) => {
  const accountCtx = c.get('account');
  const sessionId = c.get('sessionId');
  if (!accountCtx || !sessionId) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }
  const body = await parseJson(c.req.raw, changePasswordRequestSchema);
  const account = await new AccountRepository(c.env.DB).findById(accountCtx.id);
  if (!account) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }
  await new AuthService(c.env.DB).changePassword({
    account,
    currentPassword: body.currentPassword,
    newPassword: body.newPassword,
    sessionId,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), c.env.IP_HASH_PEPPER ?? 'local-ip-pepper'),
  });
  return c.json(success({ ok: true }, c.get('requestId')));
});

authRoutes.get('/account-options', requireAuth, async (c) => {
  const { AccountService } = await import('../system/account.service');
  const data = await new AccountService(c.env.DB).options();
  return c.json(success(data, c.get('requestId')));
});
