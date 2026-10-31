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

async function adminCookie(): Promise<string> {
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'root',
      displayName: '系统管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
  });
  expect(login.status).toBe(200);
  return `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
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
) {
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
  const saved = await call(`/api/v1/system/accounts/${createdBody.data.id}/permissions`, {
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
  expect(saved.status).toBe(200);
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
  it('月度利润独立授权、拒绝越权写入和归档，撤销后已有会话立即失去访问', async () => {
    const admin = await adminCookie();
    expect((await call('/api/v1/monthly-profit?month=2044-01')).status).toBe(401);
    expect(
      (
        await call('/api/v1/monthly-profit/2044-01/expenses', {
          method: 'PUT',
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(401);
    const user = await limitedUser(admin, 'profit.view.only', [
      { module: 'monthly_profit', canView: true, canEdit: false, canArchive: false },
    ]);
    const meResponse = await call('/api/v1/auth/me', { headers: { Cookie: user } });
    const me = (await meResponse.json()) as {
      data: {
        id: number;
        rowVersion: number;
        permissions: Array<{
          module: string;
          canView: boolean;
          canEdit: boolean;
          canArchive: boolean;
        }>;
      };
    };
    expect(me.data.permissions.find((item) => item.module === 'monthly_profit')).toMatchObject({
      canView: true,
      canEdit: false,
    });
    expect(
      (await call('/api/v1/monthly-profit?month=2044-01', { headers: { Cookie: user } })).status,
    ).toBe(200);
    expect(
      (
        await call('/api/v1/monthly-profit/2044-01/expenses', {
          method: 'PUT',
          headers: { Cookie: user },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(`/api/v1/system/accounts/${me.data.id}/permissions`, {
          method: 'PUT',
          headers: { Cookie: user },
          body: JSON.stringify({
            rowVersion: me.data.rowVersion,
            permissions: me.data.permissions,
          }),
        })
      ).status,
    ).toBe(403);
    const illegal = me.data.permissions.map((item) =>
      item.module === 'monthly_profit' ? { ...item, canArchive: true } : item,
    );
    expect(
      (
        await call(`/api/v1/system/accounts/${me.data.id}/permissions`, {
          method: 'PUT',
          headers: { Cookie: admin },
          body: JSON.stringify({ rowVersion: me.data.rowVersion, permissions: illegal }),
        })
      ).status,
    ).toBe(422);
    const revoked = me.data.permissions.map((item) => ({
      ...item,
      canView: false,
      canEdit: false,
      canArchive: false,
    }));
    expect(
      (
        await call(`/api/v1/system/accounts/${me.data.id}/permissions`, {
          method: 'PUT',
          headers: { Cookie: admin },
          body: JSON.stringify({ rowVersion: me.data.rowVersion, permissions: revoked }),
        })
      ).status,
    ).toBe(200);
    expect(
      (await call('/api/v1/monthly-profit?month=2044-01', { headers: { Cookie: user } })).status,
    ).toBe(403);
    expect(
      (await call('/api/v1/monthly-profit?month=2044-01', { headers: { Cookie: admin } })).status,
    ).toBe(200);
  });
  it('F02: unauthenticated foundation and audit APIs are 401', async () => {
    expect((await call('/api/v1/dashboard/foundation')).status).toBe(401);
    // 2026-09-07 待补资料模块永久删除（U-05）：端点不再注册，未认证请求落入 404。
    expect((await call('/api/v1/data-quality/foundation')).status).toBe(404);
    expect((await call('/api/v1/system/audit-logs')).status).toBe(401);
    expect((await call('/api/v1/system/audit-logs/1')).status).toBe(401);
    expect((await call('/api/v1/system/audit-logs/1/related')).status).toBe(401);
    expect((await call('/api/v1/system/archive')).status).toBe(401);
    expect((await call('/api/v1/contacts')).status).toBe(401);
  });

  it('F02: dashboard:view without customer_map cannot read quality or contacts', async () => {
    const cookie = await adminCookie();
    const userCookie = await limitedUser(cookie, 'dash.only', [
      { module: 'dashboard', canView: true, canEdit: false, canArchive: false },
    ]);
    const dashboard = await call('/api/v1/dashboard/foundation', {
      headers: { Cookie: userCookie },
    });
    expect(dashboard.status).toBe(200);
    const dash = (await dashboard.json()) as {
      data: { canViewCustomerMap: boolean; contactCount: number };
    };
    expect(dash.data.canViewCustomerMap).toBe(false);
    expect(dash.data.contactCount).toBe(0);
    // 2026-09-07 待补资料模块永久删除（U-05）：端点不再注册，已认证请求落入 404。
    expect(
      (await call('/api/v1/data-quality/foundation', { headers: { Cookie: userCookie } })).status,
    ).toBe(404);
    expect((await call('/api/v1/contacts', { headers: { Cookie: userCookie } })).status).toBe(403);
    expect(
      (await call('/api/v1/system/audit-logs', { headers: { Cookie: userCookie } })).status,
    ).toBe(403);
    expect(
      (await call('/api/v1/system/audit-logs/1', { headers: { Cookie: userCookie } })).status,
    ).toBe(403);
    expect(
      (await call('/api/v1/system/audit-logs/1/related', { headers: { Cookie: userCookie } }))
        .status,
    ).toBe(403);
    expect((await call('/api/v1/system/archive', { headers: { Cookie: userCookie } })).status).toBe(
      403,
    );
  });

  it('F02: system:view without admin cannot read accounts, audit logs or job errors', async () => {
    const cookie = await adminCookie();
    const userCookie = await limitedUser(cookie, 'sys.view.only', [
      { module: 'system', canView: true, canEdit: false, canArchive: false },
      { module: 'dashboard', canView: true, canEdit: false, canArchive: false },
    ]);
    expect(
      (await call('/api/v1/system/accounts', { headers: { Cookie: userCookie } })).status,
    ).toBe(403);
    expect(
      (await call('/api/v1/system/audit-logs', { headers: { Cookie: userCookie } })).status,
    ).toBe(403);
    expect(
      (await call('/api/v1/system/audit-logs/1', { headers: { Cookie: userCookie } })).status,
    ).toBe(403);
    expect(
      (await call('/api/v1/system/audit-logs/1/related', { headers: { Cookie: userCookie } }))
        .status,
    ).toBe(403);
    expect((await call('/api/v1/system/archive', { headers: { Cookie: userCookie } })).status).toBe(
      403,
    );
    expect(
      (await call('/api/v1/system/job-runs', { headers: { Cookie: userCookie } })).status,
    ).toBe(403);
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
    expect(
      (await call('/api/v1/organization-units/roots', { headers: { Cookie: userCookie } })).status,
    ).toBe(200);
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
          body: JSON.stringify({
            name: '越权联系人',
            affiliation: { organizationUnitId: orgId.id },
          }),
        })
      ).status,
    ).toBe(403);
  });

  it('splits contract/payment access and redacts disabled contract fields server-side', async () => {
    const cookie = await adminCookie();
    const created = await call('/api/v1/contracts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        title: '字段权限合同',
        amountCents: 123_400,
        actualAmountCents: 120_000,
      }),
    });
    expect(created.status).toBe(201);
    const contract = (await created.json()) as { data: { id: number; rowVersion: number } };
    const org = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'enterprise', name: `字段权限甲方-${Date.now()}` }),
    });
    const orgBody = (await org.json()) as { data: { id: number } };
    const parties = await call(`/api/v1/contracts/${contract.data.id}/parties`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        parties: [
          {
            organizationUnitId: orgBody.data.id,
            role: 'buyer',
            nameSnapshot: '保密甲方',
          },
        ],
        rowVersion: contract.data.rowVersion,
      }),
    });
    expect(parties.status).toBe(200);
    const partiesBody = (await parties.json()) as { data: { rowVersion: number } };
    const signed = await call(`/api/v1/contracts/${contract.data.id}/sign`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ signDate: '2026-09-07', rowVersion: partiesBody.data.rowVersion }),
    });
    expect(signed.status).toBe(200);

    const contractOnly = await limitedUser(
      cookie,
      `contract-fields-${Date.now()}`,
      [{ module: 'contract', canView: true, canEdit: true, canArchive: false }],
      {
        canViewAmount: false,
        canViewActualAmount: false,
        canViewBuyer: false,
        canViewPaymentStatus: false,
      },
    );
    const detail = await call(`/api/v1/contracts/${contract.data.id}`, {
      headers: { Cookie: contractOnly },
    });
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as {
      data: {
        amountCents: number;
        actualAmountCents: number;
        parties: Array<{ role: string }>;
        derived: { receivedTotalCents: number; receivedPct?: number };
      };
    };
    expect(detailBody.data.amountCents).toBe(0);
    expect(detailBody.data.actualAmountCents).toBe(0);
    expect(detailBody.data.parties.some((party) => party.role === 'buyer')).toBe(false);
    expect(detailBody.data.derived.receivedTotalCents).toBe(0);
    const stats = await call('/api/v1/contracts/stats', { headers: { Cookie: contractOnly } });
    expect(stats.status).toBe(200);
    const statsBody = (await stats.json()) as { data: { yearSignedActualCents: number } };
    expect(statsBody.data.yearSignedActualCents).toBe(0);
    expect(
      (
        await call(`/api/v1/contracts/${contract.data.id}`, {
          method: 'PATCH',
          headers: { Cookie: contractOnly },
          body: JSON.stringify({ amountCents: 1, rowVersion: contract.data.rowVersion }),
        })
      ).status,
    ).toBe(403);
    expect(
      (await call('/api/v1/contracts/receivables', { headers: { Cookie: contractOnly } })).status,
    ).toBe(403);

    const paymentOnly = await limitedUser(cookie, `payment-only-${Date.now()}`, [
      { module: 'payment', canView: true, canEdit: false, canArchive: false },
    ]);
    expect((await call('/api/v1/contracts', { headers: { Cookie: paymentOnly } })).status).toBe(
      403,
    );
    const receivables = await call('/api/v1/contracts/receivables', {
      headers: { Cookie: paymentOnly },
    });
    expect(receivables.status).toBe(200);
    const receivablesBody = (await receivables.json()) as {
      data: {
        total: number;
        items: Array<{
          id: number;
          buyerName: string | null;
          amountCents: number;
          outstandingCents: number;
          receivedTotalCents: number;
        }>;
      };
    };
    expect(receivablesBody.data.items).toContainEqual(
      expect.objectContaining({
        id: contract.data.id,
        buyerName: null,
        amountCents: 0,
        outstandingCents: 0,
        receivedTotalCents: 0,
      }),
    );
    const outstandingQuery = await call('/api/v1/contracts/receivables?outstandingOnly=true', {
      headers: { Cookie: paymentOnly },
    });
    const outstandingQueryBody = (await outstandingQuery.json()) as { data: { total: number } };
    expect(outstandingQuery.status).toBe(200);
    expect(outstandingQueryBody.data.total).toBe(receivablesBody.data.total);
    const summary = await call('/api/v1/contracts/receivables/summary', {
      headers: { Cookie: paymentOnly },
    });
    expect(summary.status).toBe(200);
    const summaryBody = (await summary.json()) as {
      data: {
        paidContractCount: number;
        partialContractCount: number;
        outstandingContractCount: number;
        contractTotalCents: number;
        outstandingTotalCents: number;
      };
    };
    expect(summaryBody.data.paidContractCount).toBe(0);
    expect(summaryBody.data.partialContractCount).toBe(0);
    expect(summaryBody.data.outstandingContractCount).toBe(0);
    expect(summaryBody.data.contractTotalCents).toBe(0);
    expect(summaryBody.data.outstandingTotalCents).toBe(0);
    const buyerSearch = await call(
      '/api/v1/contracts/receivables?q=%E4%BF%9D%E5%AF%86%E7%94%B2%E6%96%B9',
      { headers: { Cookie: paymentOnly } },
    );
    const buyerSearchBody = (await buyerSearch.json()) as { data: { total: number } };
    expect(buyerSearch.status).toBe(200);
    expect(buyerSearchBody.data.total).toBe(0);

    const mixedFields = await limitedUser(
      cookie,
      `contract-mixed-fields-${Date.now()}`,
      [
        { module: 'contract', canView: true, canEdit: false, canArchive: false },
        { module: 'payment', canView: true, canEdit: false, canArchive: false },
      ],
      {
        canViewAmount: true,
        canViewActualAmount: false,
        canViewBuyer: true,
        canViewPaymentStatus: true,
      },
    );
    const mixedReceivables = await call('/api/v1/contracts/receivables', {
      headers: { Cookie: mixedFields },
    });
    const mixedBody = (await mixedReceivables.json()) as {
      data: {
        items: Array<{
          id: number;
          amountCents: number;
          actualAmountCents: number;
          outstandingCents: number;
        }>;
      };
    };
    const mixedRow = mixedBody.data.items.find((item) => item.id === contract.data.id);
    expect(mixedReceivables.status).toBe(200);
    expect(mixedRow?.amountCents).toBe(123_400);
    expect(mixedRow?.actualAmountCents).toBe(0);
    // 未收 = 合同金额 − 有效到款：只要有合同金额权限就可见（与实际合同额权限无关）。
    expect(mixedRow?.outstandingCents).toBe(123_400);
  });

  it('preserves the existing buyer when a non-buyer-view editor replaces parties', async () => {
    const cookie = await adminCookie();
    const created = await call('/api/v1/contracts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ title: '甲方保留合同' }),
    });
    expect(created.status).toBe(201);
    const contract = (await created.json()) as { data: { id: number; rowVersion: number } };

    const org = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'enterprise', name: `甲方保留机构-${Date.now()}` }),
    });
    const orgBody = (await org.json()) as { data: { id: number } };

    const withBuyer = await call(`/api/v1/contracts/${contract.data.id}/parties`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        parties: [
          { organizationUnitId: orgBody.data.id, role: 'buyer', nameSnapshot: '不应被删除的甲方' },
        ],
        rowVersion: contract.data.rowVersion,
      }),
    });
    expect(withBuyer.status).toBe(200);

    const editor = await limitedUser(
      cookie,
      `buyer-guard-${Date.now()}`,
      [{ module: 'contract', canView: true, canEdit: true, canArchive: false }],
      {
        canViewAmount: false,
        canViewActualAmount: false,
        canViewBuyer: false,
        canViewPaymentStatus: false,
      },
    );

    const hidden = await call(`/api/v1/contracts/${contract.data.id}`, {
      headers: { Cookie: editor },
    });
    expect(hidden.status).toBe(200);
    const hiddenBody = (await hidden.json()) as {
      data: { rowVersion: number; parties: Array<{ role: string }> };
    };
    expect(hiddenBody.data.parties.some((party) => party.role === 'buyer')).toBe(false);

    const forgedBuyer = await call(`/api/v1/contracts/${contract.data.id}/parties`, {
      method: 'PUT',
      headers: { Cookie: editor },
      body: JSON.stringify({
        parties: [{ organizationUnitId: orgBody.data.id, role: 'buyer', nameSnapshot: '伪造甲方' }],
        rowVersion: hiddenBody.data.rowVersion,
      }),
    });
    expect(forgedBuyer.status).toBe(403);

    const resaved = await call(`/api/v1/contracts/${contract.data.id}/parties`, {
      method: 'PUT',
      headers: { Cookie: editor },
      body: JSON.stringify({ parties: [], rowVersion: hiddenBody.data.rowVersion }),
    });
    expect(resaved.status).toBe(200);

    const adminView = await call(`/api/v1/contracts/${contract.data.id}`, {
      headers: { Cookie: cookie },
    });
    const adminBody = (await adminView.json()) as {
      data: { parties: Array<{ role: string; nameSnapshot: string }> };
    };
    expect(
      adminBody.data.parties.some(
        (party) => party.role === 'buyer' && party.nameSnapshot === '不应被删除的甲方',
      ),
    ).toBe(true);
  });
});

describe('售后基础资料权限', () => {
  it('售后编辑可选择和新增联系人机构，不能进入客户管理；只读和未授权账号被拒绝', async () => {
    const admin = await adminCookie();
    const engineer = await limitedUser(admin, 'service.lookup.edit', [
      { module: 'service', canView: true, canEdit: true, canArchive: false },
      { module: 'asset', canView: true, canEdit: true, canArchive: false },
    ]);
    const viewer = await limitedUser(admin, 'service.lookup.view', [
      { module: 'service', canView: true, canEdit: false, canArchive: false },
    ]);
    const unrelated = await limitedUser(admin, 'service.lookup.none', []);
    const endpoints = [
      '/service-cases/contact-options',
      '/service-cases/organization-options',
      '/service-cases/contacts',
      '/service-cases/organizations',
    ];
    for (const endpoint of endpoints) {
      const mutation = endpoint.endsWith('/contacts') || endpoint.endsWith('/organizations');
      for (const [cookie, status] of [
        [undefined, 401],
        [viewer, 403],
        [unrelated, 403],
      ] as const) {
        const response = await call(`/api/v1${endpoint}`, {
          method: mutation ? 'POST' : 'GET',
          headers: cookie ? { Cookie: cookie } : {},
          ...(mutation ? { body: JSON.stringify({ name: '不得创建' }) } : {}),
        });
        expect(response.status).toBe(status);
      }
    }
    const headers = { Cookie: engineer };
    const orgRes = await call('/api/v1/service-cases/organizations', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: '售后专用测试机构', type: 'university' }),
    });
    expect(orgRes.status).toBe(201);
    const org = ((await orgRes.json()) as { data: { id: number } }).data;
    const contactRes = await call('/api/v1/service-cases/contacts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: '售后测试联系人',
        phone: '13800138012',
        affiliation: { organizationUnitId: org.id, isPrimary: true },
      }),
    });
    expect(contactRes.status).toBe(201);
    const contact = ((await contactRes.json()) as { data: { id: number } }).data;
    for (const suffix of ['', `?organizationUnitId=${org.id}`]) {
      const res = await call(`/api/v1/service-cases/contact-options${suffix}`, { headers });
      expect(res.status).toBe(200);
      const items = ((await res.json()) as { data: { items: Array<Record<string, unknown>> } }).data
        .items;
      const selected = items.find((item) => item.id === contact.id)!;
      expect(selected).toBeDefined();
      expect(Object.keys(selected).sort()).toEqual([
        'id',
        'name',
        'primaryOrganizationPath',
        'title',
      ]);
    }
    const orgs = await call('/api/v1/service-cases/organization-options?q=售后专用测试机构', {
      headers,
    });
    expect(orgs.status).toBe(200);
    expect(((await orgs.json()) as { data: { items: unknown[] } }).data.items).toEqual([
      { id: org.id, name: '售后专用测试机构', path: ['售后专用测试机构'] },
    ]);
    for (const [path, method] of [
      ['/contacts', 'GET'],
      ['/organization-units/search', 'GET'],
      ['/contacts', 'POST'],
      ['/organization-units', 'POST'],
      [`/contacts/${contact.id}`, 'PATCH'],
      [`/organization-units/${org.id}/archive`, 'POST'],
    ] as const) {
      expect(
        (
          await call(`/api/v1${path}`, {
            method,
            headers,
            ...(method !== 'GET' ? { body: '{}' } : {}),
          })
        ).status,
      ).toBe(403);
    }
    expect(
      (
        await call('/api/v1/service-cases/organizations', {
          method: 'POST',
          headers,
          body: JSON.stringify({ name: '非法内部机构', isInternal: true }),
        })
      ).status,
    ).toBe(422);
    expect(
      (await call('/api/v1/service-cases/contact-options?organizationUnitId=bad', { headers }))
        .status,
    ).toBe(422);
    const productRes = await call('/api/v1/products', {
      method: 'POST',
      headers: { Cookie: admin },
      body: JSON.stringify({
        brand: '权限测试',
        model: '服务录入',
        name: '服务设备',
        inventoryMode: 'serial',
      }),
    });
    expect(productRes.status).toBe(201);
    const product = ((await productRes.json()) as { data: { id: number } }).data;
    const newCaseRes = await call('/api/v1/service-cases', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        newDevice: { productId: product.id, customerOrganizationUnitId: org.id },
        reportedByContactId: contact.id,
        type: 'other',
        subject: '无合同权限测试',
        problemDescription: '测试',
      }),
    });
    expect(newCaseRes.status, await newCaseRes.clone().text()).toBe(201);
    const newCase = (
      (await newCaseRes.json()) as { data: { id: number; assets: Array<{ assetId: number }> } }
    ).data;
    const caseDetail = await call(`/api/v1/service-cases/${newCase.id}`, { headers });
    expect(
      ((await caseDetail.json()) as { data: { reportedByContactId: number } }).data
        .reportedByContactId,
    ).toBe(contact.id);
    expect(
      (
        await call('/api/v1/service-cases', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            assetIds: [newCase.assets[0]!.assetId],
            reportedByContactId: contact.id,
            type: 'other',
            subject: '已有设备权限测试',
            problemDescription: '测试',
          }),
        })
      ).status,
    ).toBe(201);
    const beforeAssets = await env.DB.prepare('SELECT COUNT(*) AS n FROM asset').first<{
      n: number;
    }>();
    for (const reportedByContactId of [undefined, null, 0]) {
      const response = await call('/api/v1/service-cases', {
        method: 'POST',
        headers,
        body: JSON.stringify({ assetIds: [newCase.assets[0]!.assetId], reportedByContactId }),
      });
      expect(response.status).toBe(422);
      const body = (await response.json()) as { error: { fields: Record<string, string> } };
      expect(body.error.fields.reportedByContactId).toBeDefined();
    }
    for (const customerOrganizationUnitId of [undefined, null, 0]) {
      const response = await call('/api/v1/service-cases', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          newDevice: { productId: product.id, customerOrganizationUnitId },
          reportedByContactId: contact.id,
        }),
      });
      expect(response.status).toBe(422);
      const body = (await response.json()) as { error: { fields: Record<string, string> } };
      expect(body.error.fields['newDevice.customerOrganizationUnitId']).toBeDefined();
    }
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM asset').first<{ n: number }>()).toEqual(
      beforeAssets,
    );
    const audits = await env.DB.prepare(
      "SELECT action FROM audit_log WHERE entity_id = ? AND action = 'contact.create'",
    )
      .bind(contact.id)
      .all();
    expect(audits.results).toHaveLength(1);
  });
});
