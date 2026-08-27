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

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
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

describe('foundation dashboard and data quality', () => {
  it('F dashboard: reports entered-contact orgs not related-orgs, and lists quality issues', async () => {
    const cookie = await adminCookie();
    const keyOrg = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: '重点无负责人大学', importance: 'key' }),
    });
    expect(keyOrg.status).toBe(201);
    const keyBody = (await json<{ data: { id: number; rowVersion: number } }>(keyOrg)).data;
    const cleared = await call(`/api/v1/organization-units/${keyBody.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ ownerAccountId: null, rowVersion: keyBody.rowVersion }),
    });
    expect(cleared.status).toBe(200);
    const lab = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'laboratory', name: '质量实验室' }),
    });
    const labId = (await json<{ data: { id: number } }>(lab)).data.id;
    await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'laboratory', name: '质量实验室', confirmSimilar: true }),
    });
    const contact = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: '无联系方式老师',
        affiliation: { organizationUnitId: labId },
      }),
    });
    expect(contact.status).toBe(201);
    const contactBody = (await json<{ data: { id: number; affiliations: Array<{ id: number }> } }>(contact)).data;
    await call(`/api/v1/contacts/${contactBody.id}/affiliations/${contactBody.affiliations[0]?.id}/end`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ endDate: '2026-01-01' }),
    });
    await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: '重复电话甲',
        phone: '139-0000-2222',
        affiliation: { organizationUnitId: labId },
      }),
    });
    await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: '重复电话乙',
        phone: '(139) 0000 2222',
        confirmDuplicate: true,
        affiliation: { organizationUnitId: labId },
      }),
    });

    const dashboard = await call('/api/v1/dashboard/foundation', { headers: { Cookie: cookie } });
    expect(dashboard.status).toBe(200);
    const dash = (await json<{
      data: {
        keyOrganizationCount: number;
        organizationsWithContactsEntered: number;
        contactCount: number;
        canViewCustomerMap: boolean;
      };
    }>(dashboard)).data;
    expect(dash.canViewCustomerMap).toBe(true);
    expect(dash.keyOrganizationCount).toBeGreaterThanOrEqual(1);
    expect(dash.organizationsWithContactsEntered).toBeGreaterThanOrEqual(1);
    expect(dash.contactCount).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(dash)).not.toContain('已建立关系');

    // 2026-08-26 待补资料模块下线，/data-quality/foundation 端点已停用。
    // const quality = await call('/api/v1/data-quality/foundation', { headers: { Cookie: cookie } });
    // expect(quality.status).toBe(200);
    // const issues = (await json<{ data: { issues: Array<{ code: string; name: string }> } }>(quality)).data.issues;
    // expect(issues.some((item) => item.code === 'key_org_without_owner')).toBe(true);
    // expect(issues.some((item) => item.code === 'contact_without_channel' && item.name === '无联系方式老师')).toBe(true);
    // expect(issues.some((item) => item.code === 'contact_without_primary')).toBe(true);
    // expect(issues.some((item) => item.code === 'duplicate_organization')).toBe(true);
    // expect(issues.some((item) => item.code === 'duplicate_contact')).toBe(true);
  });

  it('F audit: filters by action and returns field-level diffs', async () => {
    const cookie = await adminCookie();
    await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: '审计筛选大学' }),
    });
    const filtered = await call('/api/v1/system/audit-logs?action=organization.create&limit=10', {
      headers: { Cookie: cookie },
    });
    expect(filtered.status).toBe(200);
    const body = await json<{
      data: { items: Array<{ action: string; diffs: Array<{ field: string }> }>; page: { nextCursor: string | null } };
    }>(filtered);
    expect(body.data.items.length).toBeGreaterThan(0);
    expect(body.data.items.every((item) => item.action === 'organization.create')).toBe(true);
    expect(body.data.items.some((item) => item.diffs.some((diff) => diff.field.includes('name')))).toBe(true);
    expect(JSON.stringify(body.data.items[0])).not.toMatch(/"before_json"|"after_json"/);
  });

  it('dashboard recent lists are bounded', async () => {
    const cookie = await adminCookie();
    const dashboard = await call('/api/v1/dashboard/foundation', { headers: { Cookie: cookie } });
    expect(dashboard.status).toBe(200);
    const data = (await json<{
      data: { recentOrganizations: unknown[]; recentContacts: unknown[] };
    }>(dashboard)).data;
    expect(data.recentOrganizations.length).toBeLessThanOrEqual(8);
    expect(data.recentContacts.length).toBeLessThanOrEqual(8);
  });

  it('audit logs paginate with a cursor', async () => {
    const cookie = await adminCookie();
    const first = await call('/api/v1/system/audit-logs?limit=1', { headers: { Cookie: cookie } });
    expect(first.status).toBe(200);
    const firstBody = await json<{ data: { items: Array<{ id: number }>; page: { nextCursor: string | null } } }>(first);
    expect(firstBody.data.items).toHaveLength(1);
    if (firstBody.data.page.nextCursor) {
      const second = await call(
        `/api/v1/system/audit-logs?limit=1&cursor=${encodeURIComponent(firstBody.data.page.nextCursor)}`,
        { headers: { Cookie: cookie } },
      );
      expect(second.status).toBe(200);
      const secondBody = await json<{ data: { items: Array<{ id: number }> } }>(second);
      expect(secondBody.data.items[0]?.id).not.toBe(firstBody.data.items[0]?.id);
    }
  });
});
