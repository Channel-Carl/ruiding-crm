import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PERMISSION_MODULES } from '@ruiding/shared';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const origin = env.APP_ORIGIN;

async function call(path: string, init: RequestInit = {}): Promise<Response> {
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

async function adminCookie(): Promise<string> {
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({ username: 'root', displayName: '系统管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
  });
  expect(login.status).toBe(200);
  return `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
}

async function limitedUser(cookie: string, username: string, permissions: Array<{ module: string; canView: boolean; canEdit: boolean; canArchive: boolean }>) {
  const created = await call('/api/v1/system/accounts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      username,
      displayName: username,
      temporaryPassword: 'TempPassword12',
      isAdmin: false,
    }),
  });
  expect(created.status).toBe(201);
  const createdBody = (await created.json()) as { data: { id: number; rowVersion: number } };
  await call(`/api/v1/system/accounts/${createdBody.data.id}/permissions`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      rowVersion: createdBody.data.rowVersion,
      permissions: PERMISSION_MODULES.map((moduleName) => {
        const found = permissions.find((item) => item.module === moduleName);
        return {
          module: moduleName,
          canView: found?.canView ?? false,
          canEdit: found?.canEdit ?? false,
          canArchive: found?.canArchive ?? false,
        };
      }),
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password: 'TempPassword12' }),
  });
  const userCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  await call('/api/v1/auth/change-password', {
    method: 'POST',
    headers: { Cookie: userCookie },
    body: JSON.stringify({ currentPassword: 'TempPassword12', newPassword: 'ChangedPass1234' }),
  });
  return userCookie;
}

describe('slice 1 permission matrix', () => {
  it('F02: unauthenticated foundation and audit APIs are 401', async () => {
    expect((await call('/api/v1/dashboard/foundation')).status).toBe(401);
    // 2026-08-26 待补资料模块下线，端点已停用。
    // expect((await call('/api/v1/data-quality/foundation')).status).toBe(401);
    expect((await call('/api/v1/system/audit-logs')).status).toBe(401);
    expect((await call('/api/v1/contacts')).status).toBe(401);
  });

  it('F02: dashboard:view without customer_map cannot read quality or contacts', async () => {
    const cookie = await adminCookie();
    const userCookie = await limitedUser(cookie, 'dash.only', [
      { module: 'dashboard', canView: true, canEdit: false, canArchive: false },
    ]);
    const dashboard = await call('/api/v1/dashboard/foundation', { headers: { Cookie: userCookie } });
    expect(dashboard.status).toBe(200);
    const dash = (await dashboard.json()) as { data: { canViewCustomerMap: boolean; contactCount: number } };
    expect(dash.data.canViewCustomerMap).toBe(false);
    expect(dash.data.contactCount).toBe(0);
    // 2026-08-26 待补资料模块下线，端点已停用。
    // expect((await call('/api/v1/data-quality/foundation', { headers: { Cookie: userCookie } })).status).toBe(403);
    expect((await call('/api/v1/contacts', { headers: { Cookie: userCookie } })).status).toBe(403);
    expect((await call('/api/v1/system/audit-logs', { headers: { Cookie: userCookie } })).status).toBe(403);
  });

  it('F02: system:view without admin cannot read accounts, audit logs or job errors', async () => {
    const cookie = await adminCookie();
    const userCookie = await limitedUser(cookie, 'sys.view.only', [
      { module: 'system', canView: true, canEdit: false, canArchive: false },
      { module: 'dashboard', canView: true, canEdit: false, canArchive: false },
    ]);
    expect((await call('/api/v1/system/accounts', { headers: { Cookie: userCookie } })).status).toBe(403);
    expect((await call('/api/v1/system/audit-logs', { headers: { Cookie: userCookie } })).status).toBe(403);
    expect((await call('/api/v1/system/job-runs', { headers: { Cookie: userCookie } })).status).toBe(403);
  });

  it('F02: customer_map view cannot write or archive', async () => {
    const cookie = await adminCookie();
    const org = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: '权限矩阵大学' }),
    });
    const orgId = ((await org.json()) as { data: { id: number; rowVersion: number } }).data;
    const userCookie = await limitedUser(cookie, 'map.view.only', [
      { module: 'customer_map', canView: true, canEdit: false, canArchive: false },
    ]);
    expect((await call('/api/v1/organization-units/roots', { headers: { Cookie: userCookie } })).status).toBe(200);
    expect(
      (
        await call('/api/v1/organization-units', {
          method: 'POST',
          headers: { Cookie: userCookie },
          body: JSON.stringify({ type: 'university', name: '越权大学' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(`/api/v1/organization-units/${orgId.id}/archive`, {
          method: 'POST',
          headers: { Cookie: userCookie },
          body: JSON.stringify({ rowVersion: orgId.rowVersion }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call('/api/v1/contacts', {
          method: 'POST',
          headers: { Cookie: userCookie },
          body: JSON.stringify({ name: '越权联系人', affiliation: { organizationUnitId: orgId.id } }),
        })
      ).status,
    ).toBe(403);
  });
});
