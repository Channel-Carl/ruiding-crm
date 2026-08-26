import { createMiddleware } from 'hono/factory';
import type { AppBindings } from '../env';
import { SESSION_COOKIE_NAME, nowUtc } from '../lib/constants';
import { sha256Hex } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { AccountRepository, SessionRepository } from '../db/repositories/account.repository';

const PUBLIC_EXACT = new Set([
  '/api/v1/health',
  '/api/v1/setup/status',
  '/api/v1/setup/admin',
  '/api/v1/auth/login',
]);

const PASSWORD_CHANGE_ALLOWED = new Set([
  '/api/v1/auth/me',
  '/api/v1/auth/change-password',
  '/api/v1/auth/logout',
]);

function cookieToken(header: string | undefined): string | null {
  if (!header) {
    return null;
  }
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === SESSION_COOKIE_NAME) {
      return rest.join('=');
    }
  }
  return null;
}

export const sessionGuard = createMiddleware<AppBindings>(async (c, next) => {
  if (PUBLIC_EXACT.has(c.req.path)) {
    await next();
    return;
  }

  const token = cookieToken(c.req.header('Cookie'));
  if (!token) {
    await next();
    return;
  }

  const now = nowUtc();
  const tokenHash = await sha256Hex(token);
  const session = await new SessionRepository(c.env.DB).findActiveByTokenHash(tokenHash, now);
  if (!session) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }
  const account = await new AccountRepository(c.env.DB).findById(session.account_id);
  if (!account || account.is_active !== 1) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }

  c.set('account', {
    id: account.id,
    username: account.username,
    displayName: account.display_name,
    isAdmin: account.is_admin,
    isActive: account.is_active,
    mustChangePassword: account.must_change_password,
    rowVersion: account.row_version,
  });
  c.set('sessionId', session.id);

  if (account.must_change_password === 1 && !PASSWORD_CHANGE_ALLOWED.has(c.req.path)) {
    throw new AppError('PASSWORD_CHANGE_REQUIRED', '请先修改临时密码');
  }

  await c.env.DB.prepare('UPDATE session SET last_seen_at = ? WHERE id = ?')
    .bind(now, session.id)
    .run();

  await next();
});

export const requireAuth = createMiddleware<AppBindings>(async (c, next) => {
  if (!c.get('account')) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }
  await next();
});

export const requireAdmin = createMiddleware<AppBindings>(async (c, next) => {
  const account = c.get('account');
  if (!account) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }
  if (account.isAdmin !== 1) {
    throw new AppError('FORBIDDEN', '没有权限执行该操作');
  }
  await next();
});

export function requireModule(moduleName: string, level: 'view' | 'edit' | 'archive') {
  return createMiddleware<AppBindings>(async (c, next) => {
    const account = c.get('account');
    if (!account) {
      throw new AppError('UNAUTHENTICATED', '请先登录');
    }
    if (account.isAdmin === 1) {
      await next();
      return;
    }
    const row = await c.env.DB.prepare(
      `SELECT can_view, can_edit, can_archive FROM account_permission
       WHERE account_id = ? AND module = ?`,
    )
      .bind(account.id, moduleName)
      .first<{ can_view: number; can_edit: number; can_archive: number }>();
    const allowed =
      level === 'view'
        ? row?.can_view === 1
        : level === 'edit'
          ? row?.can_edit === 1
          : row?.can_archive === 1;
    if (!allowed) {
      throw new AppError('FORBIDDEN', '没有权限执行该操作');
    }
    await next();
  });
}

/**
 * slice-06: sales opportunities accept the legacy `research` permission as an
 * alternative to `opportunity`, so old accounts keep their access. The enum
 * itself is frozen and must not change.
 */
export function requireModuleAny(moduleNames: string[], level: 'view' | 'edit' | 'archive') {
  return createMiddleware<AppBindings>(async (c, next) => {
    const account = c.get('account');
    if (!account) {
      throw new AppError('UNAUTHENTICATED', '请先登录');
    }
    if (account.isAdmin === 1) {
      await next();
      return;
    }
    const placeholders = moduleNames.map(() => '?').join(', ');
    const rows = await c.env.DB.prepare(
      `SELECT module, can_view, can_edit, can_archive FROM account_permission
       WHERE account_id = ? AND module IN (${placeholders})`,
    )
      .bind(account.id, ...moduleNames)
      .all<{ module: string; can_view: number; can_edit: number; can_archive: number }>();
    const allowed = rows.results.some((row) =>
      level === 'view'
        ? row.can_view === 1
        : level === 'edit'
          ? row.can_edit === 1
          : row.can_archive === 1,
    );
    if (!allowed) {
      throw new AppError('FORBIDDEN', '没有权限执行该操作');
    }
    await next();
  });
}
