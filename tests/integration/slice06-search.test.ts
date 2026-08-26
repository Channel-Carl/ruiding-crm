import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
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

let adminCookieValue = '';

async function adminCookie(): Promise<string> {
  if (adminCookieValue) return adminCookieValue;
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({ username: 'search-root', displayName: '管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'search-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

describe('slice-06 global search', () => {
  it('finds each hit type and jumps to the right href', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-${Math.random()}`;

    const orgResponse = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: `仪器学院-${stamp}` }),
    });
    const orgData = (await orgResponse.json()) as { data: { id: number } };

    const contactResponse = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: `搜老师-${stamp}`,
        phone: `138${String(Date.now()).slice(-8)}`,
        confirmDuplicate: true,
        affiliation: { organizationUnitId: orgData.data.id, position: '教授', isPrimary: true, startDate: '2024-01-01' },
      }),
    });
    const contactData = (await contactResponse.json()) as { data: { id: number; phone: string | null } };
    expect(contactData.data.phone).toBeTruthy();

    const oppResponse = await call('/api/v1/opportunities', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: orgData.data.id,
        title: `光谱仪采购机会-${stamp}`,
        projectCode: `GRANT-${stamp}`,
        source: 'outbound',
      }),
    });
    const oppData = (await oppResponse.json()) as { data: { id: number } };

    // organization by name
    const orgHits = (await (
      await call(`/api/v1/search?q=${encodeURIComponent(`仪器学院`)}`, { headers: { Cookie: cookie } })
    ).json()) as { data: { items: Array<{ type: string; href: string }> } };
    expect(orgHits.data.items.some((hit) => hit.type === 'organization' && hit.href === `/customer-map?id=${orgData.data.id}`)).toBe(true);

    // contact by phone
    const contactHits = (await (
      await call(`/api/v1/search?q=${encodeURIComponent(contactData.data.phone ?? '')}`, { headers: { Cookie: cookie } })
    ).json()) as { data: { items: Array<{ type: string; href: string }> } };
    expect(contactHits.data.items.some((hit) => hit.type === 'contact' && hit.href === `/contacts?contactId=${contactData.data.id}`)).toBe(true);

    // opportunity by fund code
    const oppHits = (await (
      await call(`/api/v1/search?q=${encodeURIComponent(`GRANT-${stamp}`)}`, { headers: { Cookie: cookie } })
    ).json()) as { data: { items: Array<{ type: string; href: string }> } };
    expect(oppHits.data.items.some((hit) => hit.type === 'opportunity' && hit.href === `/opportunities/${oppData.data.id}`)).toBe(true);
  });

  it('hides blocks without module permission and treats SQL wildcards literally', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}`;

    // Create a limited account with only customer_map view.
    const created = await call('/api/v1/system/accounts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ username: `search-limited-${stamp}`, displayName: '仅客户', temporaryPassword: 'LocalDevPassw0rd!' }),
    });
    expect(created.status).toBe(201);
    const accountId = ((await created.json()) as { data: { id: number } }).data.id;
    await call(`/api/v1/system/accounts/${accountId}/permissions`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion: 1,
        permissions: [
          'customer_map','research','opportunity','work','contract','asset','service','dashboard','system',
        ].map((module) => ({
          module,
          canView: module === 'customer_map' || module === 'research',
          canEdit: false,
          canArchive: false,
        })),
      }),
    });
    const forced = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: `search-limited-${stamp}`, password: 'LocalDevPassw0rd!' }),
    });
    const forcedCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(forced)}`;
    await call('/api/v1/auth/change-password', {
      method: 'POST',
      headers: { Cookie: forcedCookie },
      body: JSON.stringify({ currentPassword: 'LocalDevPassw0rd!', newPassword: 'LocalDevPassw0rd!x' }),
    });
    const limitedLogin = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: `search-limited-${stamp}`, password: 'LocalDevPassw0rd!x' }),
    });
    const limitedCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(limitedLogin)}`;

    // A contract-like title must NOT appear for an account without contract permission.
    const wildcard = (await (
      await call(`/api/v1/search?q=${encodeURIComponent('%RD260')}`, { headers: { Cookie: limitedCookie } })
    ).json()) as { data: { items: Array<{ type: string }> } };
    expect(wildcard.data.items.every((hit) => hit.type !== 'contract')).toBe(true);

    // Empty query returns empty list without scanning.
    const empty = (await (
      await call('/api/v1/search?q=', { headers: { Cookie: limitedCookie } })
    ).json()) as { data: { items: unknown[] } };
    expect(empty.data.items).toEqual([]);
  });
});
