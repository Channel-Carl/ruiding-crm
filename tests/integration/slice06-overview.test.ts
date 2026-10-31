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
      username: 'ov-root',
      displayName: '管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'ov-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

interface OverviewBody {
  contacts: { items: Array<{ id: number }>; total: number };
  opportunities: {
    items: Array<{ id: number; title: string; trackingStatus: string | null; amountCents: number }>;
    total: number;
  };
  contracts: {
    items: Array<{ id: number; contractNo: string; outstandingCents: number }>;
    total: number;
  };
  assets: { items: Array<{ id: number; serialNo: string | null }>; total: number };
  serviceCases: { items: Array<{ id: number }>; total: number };
}

describe('slice-06 organization overview (customer map 360)', () => {
  it('returns all five blocks with correct counts and receivable math', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-${Math.random()}`;

    async function post<T>(
      path: string,
      body: unknown,
      useCookie = cookie,
    ): Promise<{ status: number; data: T }> {
      const response = await call(path, {
        method: 'POST',
        headers: { Cookie: useCookie },
        body: JSON.stringify(body),
      });
      return { status: response.status, data: (await response.json()) as T };
    }

    const university = (
      await post<{ data: { id: number } }>('/api/v1/organization-units', {
        type: 'university',
        name: `总览大学-${stamp}`,
      })
    ).data.data;
    const lab = (
      await post<{ data: { id: number } }>('/api/v1/organization-units', {
        type: 'laboratory',
        name: `总览实验室-${stamp}`,
        parentId: university.id,
      })
    ).data.data;

    const contact = (
      await post<{ data: { id: number } }>('/api/v1/contacts', {
        name: `总览老师-${stamp}`,
        confirmDuplicate: true,
        affiliation: {
          organizationUnitId: lab.id,
          position: '教授',
          isPrimary: true,
          startDate: '2024-01-01',
        },
      })
    ).data.data;

    const opp = (
      await post<{ data: { id: number } }>('/api/v1/opportunities', {
        organizationUnitId: lab.id,
        title: `总览机会-${stamp}`,
        currentBlocker: '已报价',
        source: 'outbound',
      })
    ).data.data;
    void contact;
    void opp;

    const product = (
      await post<{ data: { id: number } }>('/api/v1/products', {
        brand: `OVB${stamp}`,
        model: `OV${stamp}`,
        name: '总览产品',
        category: '测试',
        inventoryMode: 'serial',
      })
    ).data.data;

    // Contract with one settled installment + one unpaid installment.
    const contract = (
      await post<{ data: { id: number; rowVersion: number } }>('/api/v1/contracts', {
        title: `总览合同-${stamp}`,
        amountCents: 300000,
        actualAmountCents: 280000,
        opportunityIds: [opp.id],
      })
    ).data.data;
    let rv = contract.rowVersion;
    const parties = await call(`/api/v1/contracts/${contract.id}/parties`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        parties: [
          { organizationUnitId: university.id, role: 'buyer', nameSnapshot: '买方' },
          { organizationUnitId: lab.id, role: 'end_user', nameSnapshot: '最终用户' },
        ],
        rowVersion: rv,
      }),
    });
    expect(parties.status).toBe(200);
    rv = ((await parties.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const items = await call(`/api/v1/contracts/${contract.id}/items`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        items: [
          {
            seqNo: 1,
            productId: product.id,
            brandSnapshot: `OVB${stamp}`,
            modelSnapshot: `OV${stamp}`,
            description: '主机',
            quantity: 3,
            unitPriceCents: 100000,
            warrantyMonths: 12,
            warrantyStartRule: 'installation',
          },
        ],
        rowVersion: rv,
      }),
    });
    expect(items.status).toBe(200);
    rv = ((await items.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const plan = await call(`/api/v1/contracts/${contract.id}/payment-installments`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        items: [
          { seqNo: 1, name: '首付', dueDate: '2026-09-30', amountCents: 100000 },
          { seqNo: 2, name: '尾款', dueDate: '2026-12-31', amountCents: 200000 },
        ],
        rowVersion: rv,
      }),
    });
    expect(plan.status).toBe(200);

    // Sign auto-generates the three placeholders.
    const beforeSign = await call(`/api/v1/contracts/${contract.id}`, {
      headers: { Cookie: cookie },
    });
    rv = ((await beforeSign.json()) as { data: { rowVersion: number } }).data.rowVersion;
    const sign = await call(`/api/v1/contracts/${contract.id}/sign`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        signDate: '2026-08-26',
        rowVersion: rv,
        markLinkedOpportunitiesWon: false,
      }),
    });
    expect(sign.status).toBe(200);

    // Pay the first installment fully.
    const installments = (await (
      await call(`/api/v1/contracts/${contract.id}/payment-installments`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { data: { items: Array<{ id: number; seqNo: number }> } };
    const firstInstallment = installments.data.items.find((row) => row.seqNo === 1)!;
    const today = new Date().toISOString().slice(0, 10);
    const receipt = await post<{ data: { id: number } }>(
      `/api/v1/payment-installments/${firstInstallment.id}/receipts`,
      {
        receivedDate: today,
        amountCents: 100000,
        method: 'bank_transfer',
        idempotencyKey: crypto.randomUUID(),
      },
    );
    expect(receipt.status).toBe(201);

    // One unfinished service case on one of the generated assets.
    const assetRows = await env.DB.prepare(
      'SELECT id FROM asset WHERE contract_item_id IS NOT NULL AND archived_at IS NULL ORDER BY id DESC LIMIT 1',
    ).all<{ id: number }>();
    const assetId = assetRows.results[0]?.id ?? 0;
    expect(assetId).toBeGreaterThan(0);
    const caseResponse = await post<{ data: { id: number } }>('/api/v1/service-cases', {
      reportedByContactId: contact.id,
      assetId,
      type: 'repair',
      subject: `总览售后-${stamp}`,
      problemDescription: '测试',
    });
    expect(caseResponse.status).toBe(201);

    // Overview on the parent university must include child-lab rows.
    const overviewResponse = await call(`/api/v1/organization-units/${university.id}/overview`, {
      headers: { Cookie: cookie },
    });
    expect(overviewResponse.status).toBe(200);
    const overview = ((await overviewResponse.json()) as { data: OverviewBody }).data;

    expect(overview.contacts.total).toBeGreaterThanOrEqual(1);
    expect(overview.opportunities.items.some((item) => item.title.includes('总览机会'))).toBe(true);
    expect(
      overview.opportunities.items.find((item) => item.title.includes('总览机会'))?.trackingStatus,
    ).toBe('已报价');
    expect(
      overview.opportunities.items.find((item) => item.title.includes('总览机会'))?.amountCents,
    ).toBeTypeOf('number');
    const contractHit = overview.contracts.items.find((item) => item.contractNo.startsWith('RD'));
    expect(contractHit).toBeDefined();
    // 应收口径：合同金额 − 已到款 = 300000 − 100000（整数分）。
    expect(contractHit?.outstandingCents).toBe(200000);
    expect(overview.assets.items.length).toBeGreaterThanOrEqual(1);
    expect(overview.serviceCases.total).toBeGreaterThanOrEqual(1);
  });

  it('hides the contract block when the caller lacks contract permission', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}`;
    await call('/api/v1/system/accounts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        username: `ov-limited-${stamp}`,
        displayName: '仅客户',
        temporaryPassword: 'LocalDevPassw0rd!',
      }),
    });
    const accounts = (await (
      await call('/api/v1/system/accounts', { headers: { Cookie: cookie } })
    ).json()) as { data: Array<{ id: number; rowVersion: number; username: string }> };
    const target = accounts.data.find((account) => account.username === `ov-limited-${stamp}`);
    expect(target).toBeDefined();
    if (!target) return;
    await call(`/api/v1/system/accounts/${target.id}/permissions`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion: target.rowVersion,
        permissions: [
          'customer_map',
          'research',
          'opportunity',
          'work',
          'contract',
          'asset',
          'service',
          'dashboard',
          'system',
        ].map((module) => ({
          module,
          canView: module === 'customer_map',
          canEdit: false,
          canArchive: false,
        })),
      }),
    });
    const forced = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: target.username, password: 'LocalDevPassw0rd!' }),
    });
    const forcedCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(forced)}`;
    await call('/api/v1/auth/change-password', {
      method: 'POST',
      headers: { Cookie: forcedCookie },
      body: JSON.stringify({
        currentPassword: 'LocalDevPassw0rd!',
        newPassword: 'LocalDevPassw0rd!x',
      }),
    });
    const limitedLogin = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: target.username, password: 'LocalDevPassw0rd!x' }),
    });
    const limitedCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(limitedLogin)}`;

    const orgs = (await (
      await call('/api/v1/organization-units/roots', { headers: { Cookie: limitedCookie } })
    ).json()) as { data: Array<{ id: number }> };
    const orgId = orgs.data[0]?.id ?? 1;

    const overviewResponse = await call(`/api/v1/organization-units/${orgId}/overview`, {
      headers: { Cookie: limitedCookie },
    });
    expect(overviewResponse.status).toBe(200);
    const overview = (
      (await overviewResponse.json()) as {
        data: OverviewBody & {
          contracts: { forbidden?: boolean };
          opportunities: { forbidden?: boolean };
          assets: { forbidden?: boolean };
          serviceCases: { forbidden?: boolean };
        };
      }
    ).data;
    expect(overview.contracts.forbidden).toBe(true);
    expect(overview.contracts.items).toEqual([]);
    expect(overview.opportunities.forbidden).toBe(true);
    expect(overview.opportunities.items).toEqual([]);
    expect(overview.assets.forbidden).toBe(true);
    expect(overview.assets.items).toEqual([]);
    expect(overview.serviceCases.forbidden).toBe(true);
    expect(overview.serviceCases.items).toEqual([]);
  });

  it('shows service cases on customer 360 when the user has service but not asset permission', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}`;
    const org = (await (
      await call('/api/v1/organization-units', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ type: 'university', name: `售后可见-${stamp}` }),
      })
    ).json()) as { data: { id: number } };
    const asset = (await (
      await call('/api/v1/assets', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          sourceType: 'unknown',
          brand: `SC-${stamp}`,
          model: 'M1',
          ownerOrganizationUnitId: org.data.id,
          installedOrganizationUnitId: org.data.id,
          lifecycleStatus: 'active',
        }),
      })
    ).json()) as { data: { id: number } };
    const contactResponse = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: `售后联系人-${stamp}` }),
    });
    expect(contactResponse.status).toBe(201);
    const contactId = ((await contactResponse.json()) as { data: { id: number } }).data.id;
    const serviceCase = (await (
      await call('/api/v1/service-cases', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          reportedByContactId: contactId,
          assetId: asset.data.id,
          type: 'repair',
          subject: `售后可见工单-${stamp}`,
          problemDescription: '测试',
        }),
      })
    ).json()) as { data: { id: number } };
    expect(serviceCase.data.id).toBeGreaterThan(0);

    await call('/api/v1/system/accounts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        username: `ov-service-${stamp}`,
        displayName: '仅售后',
        temporaryPassword: 'TempPassword12',
        isAdmin: false,
      }),
    });
    const accounts = (await (
      await call('/api/v1/system/accounts', { headers: { Cookie: cookie } })
    ).json()) as { data: Array<{ id: number; rowVersion: number; username: string }> };
    const target = accounts.data.find((account) => account.username === `ov-service-${stamp}`);
    expect(target).toBeDefined();
    if (!target) return;
    await call(`/api/v1/system/accounts/${target.id}/permissions`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion: target.rowVersion,
        permissions: [
          'customer_map',
          'research',
          'opportunity',
          'work',
          'contract',
          'asset',
          'service',
          'dashboard',
          'system',
        ].map((module) => ({
          module,
          canView: module === 'customer_map' || module === 'service',
          canEdit: false,
          canArchive: false,
        })),
      }),
    });
    const login = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: target.username, password: 'TempPassword12' }),
    });
    const limitedCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
    await call('/api/v1/auth/change-password', {
      method: 'POST',
      headers: { Cookie: limitedCookie },
      body: JSON.stringify({
        currentPassword: 'TempPassword12',
        newPassword: 'LocalDevPassw0rd!x',
      }),
    });
    const relogin = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: target.username, password: 'LocalDevPassw0rd!x' }),
    });
    const serviceCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(relogin)}`;

    const overviewResponse = await call(`/api/v1/organization-units/${org.data.id}/overview`, {
      headers: { Cookie: serviceCookie },
    });
    expect(overviewResponse.status).toBe(200);
    const overview = (
      (await overviewResponse.json()) as {
        data: {
          assets: { forbidden?: boolean; items: unknown[] };
          serviceCases: { forbidden?: boolean; total: number };
        };
      }
    ).data;
    expect(overview.assets.forbidden).toBe(true);
    expect(overview.assets.items).toEqual([]);
    expect(overview.serviceCases.forbidden).toBeUndefined();
    expect(overview.serviceCases.total).toBeGreaterThanOrEqual(1);
  });
});
