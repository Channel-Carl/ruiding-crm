import { normalizeUsername } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { hashIp, hashPassword, randomToken, sha256Hex, verifyPassword } from '../../lib/crypto';
import {
  LOGIN_COOLDOWN_MS,
  LOGIN_MAX_FAILURES,
  LOGIN_WINDOW_MS,
  SESSION_ABSOLUTE_DAYS,
  SESSION_COOKIE_NAME,
  SESSION_TTL_DAYS,
  addUtcDays,
} from '../../lib/constants';
import { auditStatement } from '../../db/transaction/audit-and-settings';
import {
  AccountRepository,
  LoginAttemptRepository,
  type AccountRow,
} from '../../db/repositories/account.repository';
import { toPublicAccount } from './account-public';

/**
 * 对不存在/已停用账号执行等价 PBKDF2 验证，抹平登录响应时序差，
 * 防止通过延迟枚举有效用户名（2026-08-26 安全审计 M-2）。
 * 缓存 dummy 哈希参数，每次仍跑一次 verify，避免第二次起短路。
 */
let dummyPasswordParams: Promise<{ iterations: number; salt: string; hash: string }> | null = null;
function dummyVerifyPassword(password: string): Promise<boolean> {
  dummyPasswordParams ??= hashPassword(randomToken());
  return dummyPasswordParams.then((params) => verifyPassword(password, params));
}

export function sessionCookie(token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export class AuthService {
  constructor(private readonly db: D1Database) {}

  async login(input: {
    username: string;
    password: string;
    now: string;
    requestId: string;
    ip: string;
    pepper: string;
  }): Promise<{ token: string; cookie: string; account: AccountRow }> {
    const usernameNormalized = normalizeUsername(input.username);
    const ipHash = await hashIp(input.ip, input.pepper);
    const attempts = new LoginAttemptRepository(this.db);
    const since = new Date(new Date(input.now).getTime() - LOGIN_WINDOW_MS).toISOString();
    const failures = await attempts.recentFailures(ipHash, since);
    if (failures >= LOGIN_MAX_FAILURES) {
      throw new AppError('RATE_LIMITED', '登录尝试过多，请稍后再试');
    }

    const accounts = new AccountRepository(this.db);
    const account = await accounts.findByNormalizedUsername(usernameNormalized);
    let passwordOk = false;
    if (account !== null && account.is_active === 1) {
      passwordOk = await verifyPassword(input.password, {
        iterations: account.password_iterations,
        salt: account.password_salt,
        hash: account.password_hash,
      });
    } else {
      await dummyVerifyPassword(input.password);
    }

    if (!passwordOk || !account || account.is_active !== 1) {
      await this.db
        .prepare(
          `INSERT INTO login_attempt (username_normalized, ip_hash, succeeded, attempted_at)
           VALUES (?, ?, 0, ?)`,
        )
        .bind(usernameNormalized, ipHash, input.now)
        .run();
      await this.db
        .prepare(
          auditStatement({
            accountId: account?.id ?? null,
            action: 'auth.login_failed',
            entityType: 'account',
            entityId: account?.id ?? null,
            reason: 'invalid_credentials',
            requestId: input.requestId,
            ipHash,
            createdAt: input.now,
          }).sql,
        )
        .bind(
          ...auditStatement({
            accountId: account?.id ?? null,
            action: 'auth.login_failed',
            entityType: 'account',
            entityId: account?.id ?? null,
            reason: 'invalid_credentials',
            requestId: input.requestId,
            ipHash,
            createdAt: input.now,
          }).params,
        )
        .run();
      const cooldownSince = new Date(
        new Date(input.now).getTime() - LOGIN_COOLDOWN_MS,
      ).toISOString();
      const again = await attempts.recentFailures(ipHash, cooldownSince);
      if (again >= LOGIN_MAX_FAILURES) {
        throw new AppError('RATE_LIMITED', '登录尝试过多，请稍后再试');
      }
      throw new AppError('INVALID_CREDENTIALS', '用户名或密码不正确。请核对后再试。');
    }

    const token = randomToken();
    const tokenHash = await sha256Hex(token);
    const expiresAt = addUtcDays(input.now, SESSION_TTL_DAYS);
    const absoluteExpiresAt = addUtcDays(input.now, SESSION_ABSOLUTE_DAYS);

    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO session (
            account_id, token_hash, expires_at, absolute_expires_at, revoked_at, revoke_reason, created_at, last_seen_at
          ) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)`,
        )
        .bind(account.id, tokenHash, expiresAt, absoluteExpiresAt, input.now, input.now),
      this.db
        .prepare(
          `UPDATE account SET last_login_at = ?, updated_at = ?, row_version = row_version + 1 WHERE id = ?`,
        )
        .bind(input.now, input.now, account.id),
      this.db
        .prepare(
          `INSERT INTO login_attempt (username_normalized, ip_hash, succeeded, attempted_at)
           VALUES (?, ?, 1, ?)`,
        )
        .bind(usernameNormalized, ipHash, input.now),
      this.db
        .prepare(
          auditStatement({
            accountId: account.id,
            action: 'auth.login',
            entityType: 'account',
            entityId: account.id,
            requestId: input.requestId,
            ipHash,
            createdAt: input.now,
          }).sql,
        )
        .bind(
          ...auditStatement({
            accountId: account.id,
            action: 'auth.login',
            entityType: 'account',
            entityId: account.id,
            requestId: input.requestId,
            ipHash,
            createdAt: input.now,
          }).params,
        ),
    ]);

    const fresh = await accounts.findById(account.id);
    return {
      token,
      cookie: sessionCookie(token, SESSION_TTL_DAYS * 24 * 60 * 60),
      account: fresh ?? account,
    };
  }

  async logout(input: {
    sessionId: number;
    accountId: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }): Promise<void> {
    await this.db.batch([
      this.db
        .prepare(
          `UPDATE session SET revoked_at = ?, revoke_reason = 'logout' WHERE id = ? AND revoked_at IS NULL`,
        )
        .bind(input.now, input.sessionId),
      this.db
        .prepare(
          auditStatement({
            accountId: input.accountId,
            action: 'auth.logout',
            entityType: 'session',
            entityId: input.sessionId,
            requestId: input.requestId,
            ipHash: input.ipHash,
            createdAt: input.now,
          }).sql,
        )
        .bind(
          ...auditStatement({
            accountId: input.accountId,
            action: 'auth.logout',
            entityType: 'session',
            entityId: input.sessionId,
            requestId: input.requestId,
            ipHash: input.ipHash,
            createdAt: input.now,
          }).params,
        ),
    ]);
  }

  async changePassword(input: {
    account: AccountRow;
    currentPassword: string;
    newPassword: string;
    sessionId: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }): Promise<void> {
    const ok = await verifyPassword(input.currentPassword, {
      iterations: input.account.password_iterations,
      salt: input.account.password_salt,
      hash: input.account.password_hash,
    });
    if (!ok) {
      throw new AppError('INVALID_CREDENTIALS', '用户名或密码不正确。请核对后再试。');
    }
    const hashed = await hashPassword(input.newPassword);
    await this.db.batch([
      this.db
        .prepare(
          `UPDATE account SET
            password_iterations = ?, password_salt = ?, password_hash = ?,
            must_change_password = 0, password_changed_at = ?, updated_at = ?,
            row_version = row_version + 1
           WHERE id = ?`,
        )
        .bind(hashed.iterations, hashed.salt, hashed.hash, input.now, input.now, input.account.id),
      this.db
        .prepare(
          `UPDATE session SET revoked_at = ?, revoke_reason = 'password_changed'
           WHERE account_id = ? AND id != ? AND revoked_at IS NULL`,
        )
        .bind(input.now, input.account.id, input.sessionId),
      this.db
        .prepare(
          auditStatement({
            accountId: input.account.id,
            action: 'auth.change_password',
            entityType: 'account',
            entityId: input.account.id,
            after: { mustChangePassword: false },
            requestId: input.requestId,
            ipHash: input.ipHash,
            createdAt: input.now,
          }).sql,
        )
        .bind(
          ...auditStatement({
            accountId: input.account.id,
            action: 'auth.change_password',
            entityType: 'account',
            entityId: input.account.id,
            after: { mustChangePassword: false },
            requestId: input.requestId,
            ipHash: input.ipHash,
            createdAt: input.now,
          }).params,
        ),
    ]);
  }

  async me(account: AccountRow) {
    const accounts = new AccountRepository(this.db);
    const permissions = await accounts.permissions(account.id);
    return toPublicAccount(account, permissions);
  }
}
