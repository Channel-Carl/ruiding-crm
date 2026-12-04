import { createMiddleware } from 'hono/factory';
import type { AppBindings } from '../env';
import { SESSION_COOKIE_NAME, nowUtc } from '../lib/constants';
import { sha256Hex } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { SessionRepository } from '../db/repositories/account.repository';
import {
  ACQUISITION_MCP_PREFIX,
  acquisitionMcpPathAllowed,
} from '../modules/acquisition/mcp-access';

const LAST_SEEN_WRITE_INTERVAL_MS = 5 * 60 * 1000;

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

  const authorization = c.req.header('Authorization');
  const bearer = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
  const token = bearer ?? cookieToken(c.req.header('Cookie'));
  if (!token) {
    await next();
    return;
  }
  if (bearer && !bearer.startsWith(ACQUISITION_MCP_PREFIX))
    throw new AppError('UNAUTHENTICATED', '此接口不接受该访问凭据');
  if (
    token.startsWith(ACQUISITION_MCP_PREFIX) &&
    !acquisitionMcpPathAllowed(c.req.method, c.req.path)
  )
    throw new AppError('FORBIDDEN', '本机MCP凭据仅可访问获客上传、回执、研究资料和重点库存清单');

  const now = nowUtc();
  const tokenHash = await sha256Hex(token);
  const authenticated = await new SessionRepository(c.env.DB).findActiveAccountByTokenHash(
    tokenHash,
    now,
  );
  if (!authenticated) {
    throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
  }
  const { session_id: sessionId, session_last_seen_at: lastSeenAt, ...account } = authenticated;

  c.set('account', {
    id: account.id,
    username: account.username,
    displayName: account.display_name,
    isAdmin: account.is_admin,
    isActive: account.is_active,
    mustChangePassword: account.must_change_password,
    rowVersion: account.row_version,
  });
  c.set('actor', account);
  c.set('sessionId', sessionId);

  if (account.must_change_password === 1 && !PASSWORD_CHANGE_ALLOWED.has(c.req.path)) {
    throw new AppError('PASSWORD_CHANGE_REQUIRED', '请先修改临时密码');
  }

  const previousSeen = Date.parse(lastSeenAt);
  if (
    !Number.isFinite(previousSeen) ||
    Date.parse(now) - previousSeen >= LAST_SEEN_WRITE_INTERVAL_MS
  ) {
    await c.env.DB.prepare('UPDATE session SET last_seen_at = ? WHERE id = ?')
      .bind(now, sessionId)
      .run();
  }

  await next();
});

export const requireAuth = createMiddleware<AppBindings>(async (c, next) => {
  if (!c.get('account')) {
    throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
  }
  await next();
});

export const requireAdmin = createMiddleware<AppBindings>(async (c, next) => {
  const account = c.get('account');
  if (!account) {
    throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
  }
  if (account.isAdmin !== 1) {
    throw new AppError('FORBIDDEN', '没有权限做这件事。请联系管理员开通对应功能后再试。');
  }
  await next();
});

export async function hasModulePermission(
  db: D1Database,
  account: { id: number; isAdmin: number } | undefined,
  moduleName: string,
  level: 'view' | 'edit' | 'archive',
): Promise<boolean> {
  if (!account) return false;
  if (account.isAdmin === 1) return true;
  const row = await db
    .prepare(
      `SELECT can_view, can_edit, can_archive FROM account_permission
       WHERE account_id = ? AND module = ?`,
    )
    .bind(account.id, moduleName)
    .first<{ can_view: number; can_edit: number; can_archive: number }>();
  return level === 'view'
    ? row?.can_view === 1
    : level === 'edit'
      ? row?.can_edit === 1
      : row?.can_archive === 1;
}

export function requireModule(moduleName: string, level: 'view' | 'edit' | 'archive') {
  return createMiddleware<AppBindings>(async (c, next) => {
    const account = c.get('account');
    if (!account) {
      throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
    }
    const allowed = await hasModulePermission(c.env.DB, account, moduleName, level);
    if (!allowed) {
      throw new AppError('FORBIDDEN', '没有权限做这件事。请联系管理员开通对应功能后再试。');
    }
    await next();
  });
}

export type ContractFieldPermission = 'amount' | 'actualAmount' | 'buyer' | 'paymentStatus';

export type ContractFieldAccess = Record<ContractFieldPermission, boolean>;

const CONTRACT_FIELD_COLUMNS: Record<ContractFieldPermission, string> = {
  amount: 'can_view_contract_amount',
  actualAmount: 'can_view_actual_contract_amount',
  buyer: 'can_view_contract_buyer',
  paymentStatus: 'can_view_payment_status',
};

export async function loadContractFieldAccess(
  db: D1Database,
  account: { id: number; isAdmin: number } | undefined,
): Promise<ContractFieldAccess> {
  if (!account) {
    throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
  }
  if (account.isAdmin === 1) {
    return { amount: true, actualAmount: true, buyer: true, paymentStatus: true };
  }
  const row = await db
    .prepare(
      `SELECT can_view_contract_amount, can_view_actual_contract_amount,
              can_view_contract_buyer, can_view_payment_status,
              COALESCE((SELECT can_view FROM account_permission payment
                        WHERE payment.account_id = ? AND payment.module = 'payment'), 0)
                AS can_view_payment_module
       FROM account_permission WHERE account_id = ? AND module = 'contract'`,
    )
    .bind(account.id, account.id)
    .first<Record<string, number>>();
  return {
    amount: row?.can_view_contract_amount === 1,
    actualAmount: row?.can_view_actual_contract_amount === 1,
    buyer: row?.can_view_contract_buyer === 1,
    paymentStatus: row?.can_view_payment_status === 1 || row?.can_view_payment_module === 1,
  };
}

export function requireContractField(field: ContractFieldPermission) {
  return createMiddleware<AppBindings>(async (c, next) => {
    const account = c.get('account');
    if (!account) {
      throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
    }
    if (account.isAdmin === 1) {
      await next();
      return;
    }
    const column = CONTRACT_FIELD_COLUMNS[field];
    const paymentAlternative =
      field === 'paymentStatus'
        ? ` OR EXISTS (SELECT 1 FROM account_permission payment
                       WHERE payment.account_id = ? AND payment.module = 'payment'
                         AND payment.can_view = 1)`
        : '';
    const row = await c.env.DB.prepare(
      `SELECT CASE WHEN ${column} = 1${paymentAlternative} THEN 1 ELSE 0 END AS allowed
       FROM account_permission WHERE account_id = ? AND module = 'contract'`,
    )
      .bind(...(field === 'paymentStatus' ? [account.id, account.id] : [account.id]))
      .first<{ allowed: number }>();
    if (row?.allowed !== 1) {
      throw new AppError('FORBIDDEN', '没有这个合同字段的权限。请联系管理员开通后再试。');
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
      throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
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
      throw new AppError('FORBIDDEN', '没有权限做这件事。请联系管理员开通对应功能后再试。');
    }
    await next();
  });
}
