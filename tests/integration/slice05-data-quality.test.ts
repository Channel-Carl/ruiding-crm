import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PERMISSION_MODULES } from '@ruiding/shared';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { buildIssueKey } from '../../api/src/lib/data-quality-key';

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

let adminCookieValue = '';

async function adminCookie(): Promise<string> {
  if (adminCookieValue) return adminCookieValue;
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'dq-root',
      displayName: '质量管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'dq-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

async function limitedUser(
  cookie: string,
  username: string,
  permissions: Array<{ module: string; canView: boolean; canEdit: boolean; canArchive: boolean }>,
): Promise<string> {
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

// 2026-08-26 待补资料模块下线（路由已注释），整组测试跳过；恢复模块时同步恢复。
describe.skip('slice-5 data quality (5C)', () => {
  it('5C01: detects key org without owner and duplicate organization', async () => {
    const cookie = await adminCookie();
    const suffix = Date.now();
    const keyOrg = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: `DQ重点-${suffix}`, importance: 'key' }),
    });
    expect(keyOrg.status).toBe(201);
    const keyBody = (await json<{ data: { id: number; rowVersion: number } }>(keyOrg)).data;
    await call(`/api/v1/organization-units/${keyBody.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ ownerAccountId: null, rowVersion: keyBody.rowVersion }),
    });
    const lab = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'laboratory', name: `DQ实验室-${suffix}` }),
    });
    expect(lab.status).toBe(201);
    await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'laboratory', name: `DQ实验室-${suffix}`, confirmSimilar: true }),
    });

    const issues = await call('/api/v1/data-quality/issues?category=org', { headers: { Cookie: cookie } });
    expect(issues.status).toBe(200);
    const body = await json<{
      data: { items: Array<{ ruleCode: string; entityId: number; title: string }>; total: number };
    }>(issues);
    expect(body.data.items.some((item) => item.ruleCode === 'key_org_without_owner')).toBe(true);
    expect(body.data.items.some((item) => item.ruleCode === 'duplicate_organization')).toBe(true);
    expect(body.data.total).toBeGreaterThanOrEqual(body.data.items.length);
  });

  it('5C01: contact without channel is detected and fixed contacts disappear', async () => {
    const cookie = await adminCookie();
    const suffix = Date.now();
    const lab = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'laboratory', name: `DQ无渠道-${suffix}` }),
    });
    const labId = (await json<{ data: { id: number } }>(lab)).data.id;
    const contact = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: `DQ无渠道老师-${suffix}`,
        affiliation: { organizationUnitId: labId },
      }),
    });
    expect(contact.status).toBe(201);
    const contactBody = (await json<{ data: { id: number; rowVersion: number } }>(contact)).data;

    const before = await call('/api/v1/data-quality/issues?category=contact&severity=warning', {
      headers: { Cookie: cookie },
    });
    const beforeBody = await json<{
      data: { items: Array<{ ruleCode: string; entityId: number; issueKey: string }> };
    }>(before);
    const hit = beforeBody.data.items.find(
      (item) => item.ruleCode === 'contact_without_channel' && item.entityId === contactBody.id,
    );
    expect(hit).toBeTruthy();

    const patched = await call(`/api/v1/contacts/${contactBody.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ phone: '13800138000', rowVersion: contactBody.rowVersion }),
    });
    expect(patched.status).toBe(200);

    const after = await call('/api/v1/data-quality/issues?category=contact', { headers: { Cookie: cookie } });
    const afterBody = await json<{
      data: { items: Array<{ issueKey: string }> };
    }>(after);
    expect(afterBody.data.items.some((item) => item.issueKey === hit?.issueKey)).toBe(false);
  });

  it('5C02: opp_amount_without_override is error severity', async () => {
    const cookie = await adminCookie();
    const suffix = Date.now();
    const org = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: `DQ商机金额-${suffix}` }),
    });
    const orgId = (await json<{ data: { id: number } }>(org)).data.id;
    const product = await call('/api/v1/products', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        brand: `DQBrand${suffix}`,
        model: `DQModel${suffix}`,
        name: 'DQ测试产品',
        category: '测试',
      }),
    });
    const productId = (await json<{ data: { id: number } }>(product)).data.id;
    const opp = await call('/api/v1/opportunities', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: orgId,
        title: `DQ金额商机-${suffix}`,
        source: 'outbound',
        amountCents: 100_000,
      }),
    });
    expect(opp.status).toBe(201);
    const oppBody = (await json<{ data: { id: number; rowVersion: number } }>(opp)).data;
    const products = await call(`/api/v1/opportunities/${oppBody.id}/products`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        items: [{ productId, quantity: 1, estimatedUnitPriceCents: 100_000 }],
        rowVersion: oppBody.rowVersion,
      }),
    });
    expect(products.status).toBe(200);
    await env.DB.prepare(
      `UPDATE opportunity SET amount_cents = amount_cents + 1, amount_override_reason = NULL WHERE id = ?`,
    )
      .bind(oppBody.id)
      .run();

    const issues = await call('/api/v1/data-quality/issues?category=opportunity&severity=error', {
      headers: { Cookie: cookie },
    });
    const body = await json<{
      data: { items: Array<{ ruleCode: string; entityId: number; severity: string }> };
    }>(issues);
    expect(
      body.data.items.some(
        (item) =>
          item.ruleCode === 'opp_amount_without_override' &&
          item.entityId === oppBody.id &&
          item.severity === 'error',
      ),
    ).toBe(true);
  });

  it('5C03: permission filter hides opportunity issues from customer_map-only user', async () => {
    const cookie = await adminCookie();
    const suffix = Date.now();
    const org = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: `DQ权限-${suffix}` }),
    });
    const orgId = (await json<{ data: { id: number } }>(org)).data.id;
    await call('/api/v1/opportunities', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: orgId,
        title: `DQ权限商机-${suffix}`,
        source: 'outbound',
        amountCents: 50_00,
      }),
    });

    const adminSummary = await call('/api/v1/data-quality/summary', { headers: { Cookie: cookie } });
    const adminBody = await json<{ data: { byCategory: { opportunity: number }; total: number } }>(adminSummary);
    expect(adminBody.data.byCategory.opportunity).toBeGreaterThanOrEqual(1);

    const limitedCookie = await limitedUser(cookie, `dq-limited-${suffix}`, [
      { module: 'customer_map', canView: true, canEdit: false, canArchive: false },
    ]);
    const limitedSummary = await call('/api/v1/data-quality/summary', { headers: { Cookie: limitedCookie } });
    const limitedBody = await json<{ data: { byCategory: { opportunity: number }; total: number } }>(
      limitedSummary,
    );
    expect(limitedBody.data.byCategory.opportunity ?? 0).toBe(0);

    const limitedIssues = await call('/api/v1/data-quality/issues?category=opportunity', {
      headers: { Cookie: limitedCookie },
    });
    const limitedIssuesBody = await json<{ data: { items: unknown[]; total: number } }>(limitedIssues);
    expect(limitedIssuesBody.data.items).toHaveLength(0);
    expect(limitedIssuesBody.data.total).toBe(0);
    expect(limitedBody.data.total).toBeLessThan(adminBody.data.total);
  });

  it('5C03: summary totals match list totals for filtered category', async () => {
    const cookie = await adminCookie();
    const summary = await call('/api/v1/data-quality/summary', { headers: { Cookie: cookie } });
    const summaryBody = await json<{ data: { byCategory: { org: number } } }>(summary);
    const list = await call('/api/v1/data-quality/issues?category=org&pageSize=100', {
      headers: { Cookie: cookie },
    });
    const listBody = await json<{ data: { total: number } }>(list);
    expect(listBody.data.total).toBe(summaryBody.data.byCategory.org);
  });

  it('5C04: issueKey is stable across repeated queries', async () => {
    const cookie = await adminCookie();
    const suffix = Date.now();
    const org = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: `DQ稳定-${suffix}`, importance: 'key' }),
    });
    const orgBody = (await json<{ data: { id: number; rowVersion: number } }>(org)).data;
    await call(`/api/v1/organization-units/${orgBody.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ ownerAccountId: null, rowVersion: orgBody.rowVersion }),
    });
    const expectedKey = buildIssueKey('key_org_without_owner', 'organization_unit', orgBody.id);

    const first = await call('/api/v1/data-quality/issues?category=org', { headers: { Cookie: cookie } });
    const firstBody = await json<{
      data: { items: Array<{ issueKey: string; entityId: number; ruleCode: string }> };
    }>(first);
    const second = await call('/api/v1/data-quality/issues?category=org', { headers: { Cookie: cookie } });
    const secondBody = await json<{
      data: { items: Array<{ issueKey: string; entityId: number; ruleCode: string }> };
    }>(second);
    const firstHit = firstBody.data.items.find(
      (item) => item.entityId === orgBody.id && item.issueKey === expectedKey,
    );
    const secondHit = secondBody.data.items.find(
      (item) => item.entityId === orgBody.id && item.issueKey === expectedKey,
    );
    expect(firstHit?.issueKey).toBe(expectedKey);
    expect(secondHit?.issueKey).toBe(expectedKey);
  });

  it('5C05: duplicate contact channel is warning only', async () => {
    const cookie = await adminCookie();
    const suffix = Date.now();
    const lab = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'laboratory', name: `DQ重复-${suffix}` }),
    });
    const labId = (await json<{ data: { id: number } }>(lab)).data.id;
    await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: `DQ重复甲-${suffix}`,
        phone: '137-0000-8888',
        affiliation: { organizationUnitId: labId },
      }),
    });
    await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: `DQ重复乙-${suffix}`,
        phone: '13700008888',
        confirmDuplicate: true,
        affiliation: { organizationUnitId: labId },
      }),
    });

    const issues = await call('/api/v1/data-quality/issues?category=contact&severity=warning', {
      headers: { Cookie: cookie },
    });
    expect(issues.status).toBe(200);
    const body = await json<{
      data: { items: Array<{ ruleCode: string; severity: string; title: string }> };
    }>(issues);
    const dupes = body.data.items.filter((item) => item.ruleCode === 'duplicate_contact_channel');
    expect(dupes.length).toBeGreaterThanOrEqual(2);
    expect(dupes.every((item) => item.severity === 'warning')).toBe(true);
  });

  it('5C06: issues endpoint supports pagination', async () => {
    const cookie = await adminCookie();
    const page1 = await call('/api/v1/data-quality/issues?page=1&pageSize=2', { headers: { Cookie: cookie } });
    expect(page1.status).toBe(200);
    const body1 = await json<{ data: { items: unknown[]; page: number; pageSize: number; total: number } }>(page1);
    expect(body1.data.page).toBe(1);
    expect(body1.data.pageSize).toBe(2);
    expect(body1.data.items.length).toBeLessThanOrEqual(2);
    if (body1.data.total > 2) {
      const page2 = await call('/api/v1/data-quality/issues?page=2&pageSize=2', { headers: { Cookie: cookie } });
      const body2 = await json<{ data: { items: Array<{ issueKey: string }> } }>(page2);
      const keys1 = (body1.data.items as Array<{ issueKey: string }>).map((item) => item.issueKey);
      const keys2 = body2.data.items.map((item) => item.issueKey);
      expect(keys2.some((key) => keys1.includes(key))).toBe(false);
    }
  });

  it('5C06: context endpoint returns issue detail', async () => {
    const cookie = await adminCookie();
    const suffix = Date.now();
    const org = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: `DQ上下文-${suffix}`, importance: 'key' }),
    });
    const orgBody = (await json<{ data: { id: number; rowVersion: number } }>(org)).data;
    await call(`/api/v1/organization-units/${orgBody.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ ownerAccountId: null, rowVersion: orgBody.rowVersion }),
    });
    const issueKey = buildIssueKey('key_org_without_owner', 'organization_unit', orgBody.id);
    const context = await call(`/api/v1/data-quality/issues/${encodeURIComponent(issueKey)}/context`, {
      headers: { Cookie: cookie },
    });
    expect(context.status).toBe(200);
    const body = await json<{
      data: { issueKey: string; issue: { title: string }; context: { suggestion: string } };
    }>(context);
    expect(body.data.issueKey).toBe(issueKey);
    expect(body.data.issue.title).toBe('重点机构缺负责人');
    expect(body.data.context.suggestion).toContain('负责人');
  });

  it('requires authentication', async () => {
    expect((await call('/api/v1/data-quality/summary')).status).toBe(401);
    expect((await call('/api/v1/data-quality/issues')).status).toBe(401);
  });
});
