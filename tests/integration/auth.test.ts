import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { PERMISSION_MODULES } from '@ruiding/shared';

const origin = env.APP_ORIGIN;

async function call(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Origin') && init.method && init.method !== 'GET') {
    headers.set('Origin', origin);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`https://localhost${path}`, { ...init, headers }), env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

function cookieFrom(response: Response): string {
  const header = response.headers.get('set-cookie') ?? '';
  const match = header.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ?? '';
}

describe('setup and auth', () => {
  it('B01: missing or wrong bootstrap token cannot create admin', async () => {
    const missing = await call('/api/v1/setup/admin', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', displayName: '管理员', password: 'LocalDevPassw0rd!' }),
    });
    expect(missing.status).toBe(403);

    const wrong = await call('/api/v1/setup/admin', {
      method: 'POST',
      headers: { 'X-Bootstrap-Token': 'wrong-token', Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: '管理员', password: 'LocalDevPassw0rd!' }),
    });
    expect(wrong.status).toBe(403);
  });

  it('B02: concurrent setup allows at most one success', async () => {
    const body = JSON.stringify({ username: 'root', displayName: '系统管理员', password: 'LocalDevPassw0rd!' });
    const headers = {
      'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token',
      Origin: origin,
      'Content-Type': 'application/json',
    };
    const [first, second] = await Promise.all([
      call('/api/v1/setup/admin', { method: 'POST', headers, body }),
      call('/api/v1/setup/admin', { method: 'POST', headers, body: JSON.stringify({ username: 'other', displayName: '另一人', password: 'LocalDevPassw0rd!' }) }),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toContain(201);
    expect(statuses.some((status) => status === 409 || status === 201)).toBe(true);
    expect([first, second].filter((item) => item.status === 201)).toHaveLength(1);
  });

  it('B03/B04/B10: login cookie is host-only and D1 stores only the hash', async () => {
    const login = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
    });
    expect(login.status).toBe(200);
    const setCookie = login.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).not.toContain('Domain=');
    const token = cookieFrom(login);
    expect(token.length).toBeGreaterThan(20);
    const stored = await env.DB.prepare('SELECT token_hash FROM session').all<{ token_hash: string }>();
    expect(stored.results.some((row) => row.token_hash === token)).toBe(false);
    const loginBody = JSON.stringify(await login.json());
    expect(loginBody).not.toMatch(/password_hash|password_salt|token_hash|passwordHash/i);

    const wrongOrigin = await call('/api/v1/auth/login', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
    });
    expect(wrongOrigin.status).toBe(403);

    const unknown = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'nobody', password: 'LocalDevPassw0rd!' }),
    });
    const badPassword = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'root', password: 'definitely-wrong-pass' }),
    });
    const unknownBody = (await unknown.json()) as { error: { code: string; message: string } };
    const badBody = (await badPassword.json()) as { error: { code: string; message: string } };
    expect(unknown.status).toBe(401);
    expect(badPassword.status).toBe(401);
    expect(unknownBody.error.code).toBe(badBody.error.code);
    expect(unknownBody.error.message).toBe(badBody.error.message);

    const audits = await env.DB.prepare(
      `SELECT action, before_json, after_json FROM audit_log WHERE action IN ('auth.login','auth.login_failed','setup.admin')`,
    ).all<{ action: string; before_json: string | null; after_json: string | null }>();
    expect(audits.results.some((row) => row.action === 'auth.login')).toBe(true);
    expect(audits.results.some((row) => row.action === 'auth.login_failed')).toBe(true);
    const blob = JSON.stringify(audits.results);
    expect(blob).not.toMatch(/password_hash|password_salt|LocalDevPassw0rd/);
  });

  it('B04: too many failures return 429', async () => {
    const isolated = { 'CF-Connecting-IP': '203.0.113.50' };
    for (let i = 0; i < 5; i += 1) {
      await call('/api/v1/auth/login', {
        method: 'POST',
        headers: isolated,
        body: JSON.stringify({ username: 'rate.limit', password: 'wrong-password-12' }),
      });
    }
    const limited = await call('/api/v1/auth/login', {
      method: 'POST',
      headers: isolated,
      body: JSON.stringify({ username: 'rate.limit', password: 'wrong-password-12' }),
    });
    expect(limited.status).toBe(429);
    const body = (await limited.json()) as { error: { code: string } };
    expect(body.error.code).toBe('RATE_LIMITED');
  });

  it('L-1: username lockout is per IP so the real user can still log in from another IP', async () => {
    const attacker = { 'CF-Connecting-IP': '198.51.100.20' };
    for (let i = 0; i < 5; i += 1) {
      await call('/api/v1/auth/login', {
        method: 'POST',
        headers: attacker,
        body: JSON.stringify({ username: 'root', password: 'wrong-password-12' }),
      });
    }
    const locked = await call('/api/v1/auth/login', {
      method: 'POST',
      headers: attacker,
      body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
    });
    expect(locked.status).toBe(429);

    const legit = await call('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.80' },
      body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
    });
    expect(legit.status).toBe(200);
  });

  it('B05-B09: deactivate, reset, last admin, 403 and invalid permissions', async () => {
    const adminLogin = await call('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.10' },
      body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
    });
    expect(adminLogin.status).toBe(200);
    const adminCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(adminLogin)}`;
    const created = await call('/api/v1/system/accounts', {
      method: 'POST',
      headers: { Cookie: adminCookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'sales.one',
        displayName: '销售一',
        temporaryPassword: 'TempPassword12',
        isAdmin: false,
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { data: { id: number; rowVersion: number } };

    const userLogin = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'sales.one', password: 'TempPassword12' }),
    });
    expect(userLogin.status).toBe(200);
    const userLoginBody = (await userLogin.json()) as {
      data: { mustChangePassword: boolean; rowVersion: number };
    };
    expect(userLoginBody.data.mustChangePassword).toBe(true);
    const userCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(userLogin)}`;
    const meBeforeChange = await call('/api/v1/auth/me', { headers: { Cookie: userCookie } });
    expect(meBeforeChange.status).toBe(200);
    const meBeforeBody = (await meBeforeChange.json()) as { data: { rowVersion: number } };
    const forbiddenAccounts = await call('/api/v1/system/accounts', { headers: { Cookie: userCookie } });
    expect(forbiddenAccounts.status).toBe(403);

    const adminMe = (await (await call('/api/v1/auth/me', { headers: { Cookie: adminCookie } })).json()) as {
      data: { id: number; rowVersion: number };
    };
    const deactivate = await call(`/api/v1/system/accounts/${createdBody.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: adminCookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: false, rowVersion: meBeforeBody.data.rowVersion }),
    });
    expect(deactivate.status).toBe(200);
    const deactivateBody = (await deactivate.json()) as { data: { rowVersion: number } };
    const staleSession = await call('/api/v1/auth/me', { headers: { Cookie: userCookie } });
    expect(staleSession.status).toBe(401);

    const reactivate = await call(`/api/v1/system/accounts/${createdBody.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: adminCookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: true, rowVersion: deactivateBody.data.rowVersion }),
    });
    expect(reactivate.status).toBe(200);

    const liveAgain = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'sales.one', password: 'TempPassword12' }),
    });
    expect(liveAgain.status).toBe(200);
    const liveCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(liveAgain)}`;
    const liveBody = (await liveAgain.json()) as { data: { rowVersion: number } };

    const reset = await call(`/api/v1/system/accounts/${createdBody.data.id}/reset-password`, {
      method: 'POST',
      headers: { Cookie: adminCookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ temporaryPassword: 'NewestTemp1234', rowVersion: liveBody.data.rowVersion }),
    });
    expect(reset.status).toBe(200);
    const revokedAfterReset = await call('/api/v1/auth/me', { headers: { Cookie: liveCookie } });
    expect(revokedAfterReset.status).toBe(401);
    const oldPassword = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'sales.one', password: 'TempPassword12' }),
    });
    expect(oldPassword.status).toBe(401);
    const newLogin = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'sales.one', password: 'NewestTemp1234' }),
    });
    expect(newLogin.status).toBe(200);
    const newLoginBody = (await newLogin.json()) as { data: { mustChangePassword: boolean } };
    expect(newLoginBody.data.mustChangePassword).toBe(true);
    const newUserCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(newLogin)}`;
    const blocked = await call('/api/v1/account-options', { headers: { Cookie: newUserCookie } });
    expect(blocked.status).toBe(403);
    const change = await call('/api/v1/auth/change-password', {
      method: 'POST',
      headers: { Cookie: newUserCookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'NewestTemp1234', newPassword: 'ChangedPass1234' }),
    });
    expect(change.status).toBe(200);
    const stillForbidden = await call('/api/v1/system/accounts', { headers: { Cookie: newUserCookie } });
    expect(stillForbidden.status).toBe(403);

    const accountsAfter = await call('/api/v1/system/accounts', { headers: { Cookie: adminCookie } });
    expect(accountsAfter.status).toBe(200);
    const accountsBody = (await accountsAfter.json()) as {
      data: Array<{ id: number; rowVersion: number }>;
    };
    const salesRow = accountsBody.data.find((row) => row.id === createdBody.data.id);
    expect(salesRow).toBeDefined();

    const illegal = await call(`/api/v1/system/accounts/${createdBody.data.id}/permissions`, {
      method: 'PUT',
      headers: { Cookie: adminCookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rowVersion: salesRow!.rowVersion,
        permissions: PERMISSION_MODULES.map((moduleName) => ({
          module: moduleName,
          canView: false,
          canEdit: moduleName === 'system',
          canArchive: false,
        })),
      }),
    });
    expect(illegal.status).toBe(422);

    const legalPermissions = await call(`/api/v1/system/accounts/${createdBody.data.id}/permissions`, {
      method: 'PUT',
      headers: { Cookie: adminCookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rowVersion: salesRow!.rowVersion,
        permissions: PERMISSION_MODULES.map((moduleName) => ({
          module: moduleName,
          canView: moduleName === 'dashboard',
          canEdit: false,
          canArchive: false,
        })),
      }),
    });
    expect(legalPermissions.status).toBe(200);

    const lastAdmin = await call(`/api/v1/system/accounts/${adminMe.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: adminCookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isAdmin: false, rowVersion: adminMe.data.rowVersion }),
    });
    expect(lastAdmin.status).toBe(422);
    const lastAdminDeactivate = await call(`/api/v1/system/accounts/${adminMe.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: adminCookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: false, rowVersion: adminMe.data.rowVersion }),
    });
    expect(lastAdminDeactivate.status).toBe(422);

    const audits = await env.DB.prepare(
      `SELECT action, before_json, after_json FROM audit_log
       WHERE action IN ('account.update','account.reset_password','account.permissions','account.create')`,
    ).all<{ action: string; before_json: string | null; after_json: string | null }>();
    expect(audits.results.some((row) => row.action === 'account.update')).toBe(true);
    expect(audits.results.some((row) => row.action === 'account.reset_password')).toBe(true);
    expect(audits.results.some((row) => row.action === 'account.permissions')).toBe(true);
    expect(JSON.stringify(audits.results)).not.toMatch(
      /password_hash|password_salt|token_hash|NewestTemp1234|ChangedPass1234|TempPassword12/i,
    );
  });
});
