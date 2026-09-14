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
  const response = await worker.fetch(
    new Request(`https://localhost${path}`, { ...init, headers }),
    env,
    ctx,
  );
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
    body: JSON.stringify({
      username: 'dash-root',
      displayName: '看板管理员',
      password: 'LocalDevPassw0rd!',
    }),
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
  contractFieldPermissions?: {
    canViewAmount: boolean;
    canViewActualAmount: boolean;
    canViewBuyer: boolean;
    canViewPaymentStatus: boolean;
  },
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
      ...(contractFieldPermissions ? { contractFieldPermissions } : {}),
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
    const limitedSummary = await call('/api/v1/dashboard/summary', {
      headers: { Cookie: limitedCookie },
    });
    const limitedBody = (await limitedSummary.json()) as {
      data: { widgets: Record<string, unknown> };
    };
    expect(limitedBody.data.widgets.activeOpportunities).toBeUndefined();
    expect(limitedBody.data.widgets.homeActiveAmount).toBeUndefined();
    expect(limitedBody.data.funnel).toBeUndefined();

    const mapCookie = await limitedUser(cookie, `dash-map-${Date.now()}`, [
      { module: 'dashboard', canView: true, canEdit: false, canArchive: false },
      { module: 'customer_map', canView: true, canEdit: false, canArchive: false },
    ]);
    const mapSummary = await call('/api/v1/dashboard/summary', {
      headers: { Cookie: mapCookie },
    });
    expect(mapSummary.status).toBe(200);
    const mapBody = (await mapSummary.json()) as {
      data: { provinces?: unknown[]; keyOrganizationRanking?: unknown[]; funnel?: unknown[] };
    };
    expect(mapBody.data.provinces).toBeDefined();
    expect(mapBody.data.keyOrganizationRanking).toBeDefined();
    expect(mapBody.data.funnel).toBeUndefined();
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

  it('home customer distribution includes key organizations without opportunities', async () => {
    const cookie = await adminCookie();
    const stamp = Date.now();
    const province = `独立分布省-${stamp}`;
    const eligible = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        type: 'research_institute',
        name: `无商机重点机构-${stamp}`,
        province,
        importance: 'key',
      }),
    });
    expect(eligible.status).toBe(201);
    const eligibleId = ((await eligible.json()) as { data: { id: number } }).data.id;

    for (const input of [
      {
        type: 'university',
        name: `普通机构-${stamp}`,
        province,
        importance: 'normal',
      },
      {
        type: 'enterprise',
        name: `内部重点机构-${stamp}`,
        province,
        importance: 'key',
        isInternal: true,
      },
      {
        type: 'research_institute',
        name: `未填省份重点机构-${stamp}`,
        importance: 'key',
      },
    ]) {
      const response = await call('/api/v1/organization-units', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify(input),
      });
      expect(response.status).toBe(201);
    }

    const opportunityCount = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM opportunity WHERE organization_unit_id = ?',
    )
      .bind(eligibleId)
      .first<{ count: number }>();
    expect(opportunityCount?.count).toBe(0);

    const summary = await call('/api/v1/dashboard/summary', { headers: { Cookie: cookie } });
    expect(summary.status).toBe(200);
    const body = (await summary.json()) as {
      data: {
        provinces: Array<{
          province: string;
          count: number;
          amountCents: number;
          drillDown: Record<string, string>;
        }>;
        keyOrganizationRanking: Array<{ organizationId: number }>;
      };
    };
    expect(body.data.provinces.find((row) => row.province === province)).toEqual({
      province,
      count: 1,
      amountCents: 0,
      drillDown: { province, importance: 'key' },
    });
    expect(body.data.keyOrganizationRanking.some((row) => row.organizationId === eligibleId)).toBe(
      true,
    );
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

  it('5A10: dashboard endpoints reject users without dashboard view', async () => {
    const cookie = await adminCookie();
    const noDash = await limitedUser(cookie, `no-dash-${Date.now()}`, [
      { module: 'dashboard', canView: false, canEdit: false, canArchive: false },
      { module: 'opportunity', canView: true, canEdit: true, canArchive: false },
    ]);
    const response = await call('/api/v1/dashboard/summary', { headers: { Cookie: noDash } });
    expect(response.status).toBe(403);
  });

  it('does not expose payment preview without actual contract amount permission', async () => {
    const cookie = await adminCookie();
    const limitedCookie = await limitedUser(
      cookie,
      `dash-payment-no-amount-${Date.now()}`,
      [
        { module: 'dashboard', canView: true, canEdit: false, canArchive: false },
        { module: 'contract', canView: true, canEdit: false, canArchive: false },
        { module: 'payment', canView: true, canEdit: false, canArchive: false },
      ],
      {
        canViewAmount: false,
        canViewActualAmount: false,
        canViewBuyer: false,
        canViewPaymentStatus: true,
      },
    );
    const response = await call('/api/v1/dashboard/summary', {
      headers: { Cookie: limitedCookie },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { paymentPreview?: unknown[] } };
    expect(body.data.paymentPreview).toBeUndefined();

    const financeResponse = await call('/api/v1/dashboard/finance', {
      headers: { Cookie: limitedCookie },
    });
    expect(financeResponse.status).toBe(200);
    const financeBody = (await financeResponse.json()) as {
      data: { widgets: Record<string, unknown> };
    };
    expect(financeBody.data.widgets.received).toBeDefined();
    expect(financeBody.data.widgets.receivable).toBeUndefined();
    expect(financeBody.data.widgets.overdueReceivable).toBeUndefined();
  });

  it('payment preview includes the contract title', async () => {
    const cookie = await adminCookie();
    const stamp = Date.now();
    const title = `看板回款合同主题-${stamp}`;
    const org = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: `看板回款大学-${stamp}` }),
    });
    const orgId = ((await org.json()) as { data: { id: number } }).data.id;
    const account = await env.DB.prepare(
      "SELECT id FROM account WHERE username_normalized = 'dash-root'",
    ).first<{ id: number }>();

    const contract = await env.DB.prepare(
      `INSERT INTO contract (
           contract_no, title, status, sign_date, amount_cents,
           owner_account_id, created_by_account_id, created_at, updated_at
         ) VALUES (?, ?, 'signed', '2026-01-01', 10000, ?, ?, ?, ?)`,
    )
      .bind(
        `RD${String(stamp).slice(-9)}`,
        title,
        account!.id,
        account!.id,
        new Date().toISOString(),
        new Date().toISOString(),
      )
      .run();
    const contractId = Number(contract.meta.last_row_id);
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO contract_party (
             contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at
           ) VALUES (?, ?, 'buyer', ?, ?, ?)`,
      ).bind(
        contractId,
        orgId,
        `看板回款大学-${stamp}`,
        new Date().toISOString(),
        new Date().toISOString(),
      ),
      env.DB.prepare(
        `INSERT INTO payment_installment (
             contract_id, seq_no, name, due_date, amount_cents, created_at, updated_at
           ) VALUES (?, 1, '测试款', '2000-01-01', 10000, ?, ?)`,
      ).bind(contractId, new Date().toISOString(), new Date().toISOString()),
    ]);

    const response = await call('/api/v1/dashboard/summary', { headers: { Cookie: cookie } });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { paymentPreview: Array<{ contractId: number; contractTitle: string }> };
    };
    expect(
      body.data.paymentPreview.find((item) => item.contractId === contractId)?.contractTitle,
    ).toBe(title);
  });
});
