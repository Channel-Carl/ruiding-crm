import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PERMISSION_MODULES, weightedAmountCents } from '@ruiding/shared';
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
    body: JSON.stringify({ username: 'dash-root', displayName: '看板管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'dash-root', password: 'LocalDevPassw0rd!' }),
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

describe('slice-5 dashboard (5A)', () => {
  it('5A03: weighted amount uses integer cents rounding', () => {
    expect(weightedAmountCents(100_00 * 33)).toBe(33_00);
    expect(weightedAmountCents(100_00 * 33 + 100_00 * 33)).toBe(66_00);
  });

  it('5A01/5A04: summary returns timezone envelope and permission-filtered widgets', async () => {
    const cookie = await adminCookie();
    const org = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: `看板大学-${Date.now()}` }),
    });
    const orgId = ((await org.json()) as { data: { id: number } }).data.id;

    const opp = await call('/api/v1/opportunities', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: orgId,
        title: `看板商机-${Date.now()}`,
        source: 'outbound',
        amountCents: 500_000_00,
      }),
    });
    expect(opp.status).toBe(201);

    const summary = await call('/api/v1/dashboard/summary', { headers: { Cookie: cookie } });
    expect(summary.status).toBe(200);
    const body = (await summary.json()) as {
      data: {
        timezone: string;
        asOf: string;
        generatedAt: string;
        widgets: Record<string, { value: number | null; count?: number }>;
      };
    };
    expect(body.data.timezone).toBe('Asia/Shanghai');
    expect(body.data.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.data.widgets.activeOpportunities?.count).toBeGreaterThanOrEqual(1);
    expect(body.data.widgets.homeActiveAmount?.value).toBeGreaterThanOrEqual(0);
    expect(body.data.widgets.homeActiveCount?.value).toBeGreaterThanOrEqual(1);
    expect(body.data.funnel?.length).toBeGreaterThanOrEqual(1);
    expect(body.data.funnel?.some((stage) => stage.key.startsWith('stage_'))).toBeFalsy();

    const limitedCookie = await limitedUser(cookie, `dash-limited-${Date.now()}`, [
      { module: 'dashboard', canView: true, canEdit: false, canArchive: false },
      { module: 'opportunity', canView: false, canEdit: false, canArchive: false },
    ]);
    const limitedSummary = await call('/api/v1/dashboard/summary', { headers: { Cookie: limitedCookie } });
    const limitedBody = (await limitedSummary.json()) as { data: { widgets: Record<string, unknown> } };
    expect(limitedBody.data.widgets.activeOpportunities).toBeUndefined();
    expect(limitedBody.data.widgets.homeActiveAmount).toBeUndefined();
    expect(limitedBody.data.funnel).toBeUndefined();
  });

  it('5A11: home avg contract value uses contract count denominator', async () => {
    const cookie = await adminCookie();
    const summary = await call('/api/v1/dashboard/summary', { headers: { Cookie: cookie } });
    expect(summary.status).toBe(200);
    const body = (await summary.json()) as {
      data: {
        widgets: {
          homeSignedAmount?: { value: number | null; count?: number };
          homeAvgContractValue?: { value: number | null; deltaPct: number | null };
        };
      };
    };
    const signed = body.data.widgets.homeSignedAmount;
    const avg = body.data.widgets.homeAvgContractValue;
    if (!signed?.count || signed.count === 0 || signed.value === null || avg?.value === null) {
      expect(avg?.value ?? null).toBeNull();
      return;
    }
    expect(avg?.value).toBe(Math.round(signed.value / signed.count));
  });

  it('5A12: funnel uses tracking status keys not pipeline stages', async () => {
    const cookie = await adminCookie();
    const summary = await call('/api/v1/dashboard/summary', { headers: { Cookie: cookie } });
    const body = (await summary.json()) as { data: { funnel?: Array<{ key: string }> } };
    const keys = body.data.funnel?.map((stage) => stage.key) ?? [];
    expect(keys).toContain('tracking_active');
    expect(keys).not.toContain('lead');
    expect(keys).not.toContain('stage_lead');
  });

  it('5A05: pipeline drill-down count matches opportunity list filter', async () => {
    const cookie = await adminCookie();
    const pipeline = await call('/api/v1/dashboard/pipeline', { headers: { Cookie: cookie } });
    expect(pipeline.status).toBe(200);
    const pipelineBody = (await pipeline.json()) as {
      data: { widgets: Record<string, { count?: number; drillDown?: Record<string, string> }> };
    };
    const lead = pipelineBody.data.widgets.lead;
    if (!lead?.drillDown) {
      return;
    }
    const list = await call(`/api/v1/opportunities?${new URLSearchParams(lead.drillDown)}`, {
      headers: { Cookie: cookie },
    });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { data: { total: number } };
    expect(listBody.data.total).toBe(lead.count ?? 0);
  });

  it('5A10: dashboard endpoints reject users without dashboard view', async () => {
    const cookie = await adminCookie();
    const noDash = await limitedUser(cookie, `no-dash-${Date.now()}`, [
      { module: 'dashboard', canView: false, canEdit: false, canArchive: false },
      { module: 'opportunity', canView: true, canEdit: true, canArchive: false },
    ]);
    const response = await call('/api/v1/dashboard/summary', { headers: { Cookie: noDash } });
    expect(response.status).toBe(403);
  });
});
