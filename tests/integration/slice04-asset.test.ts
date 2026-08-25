import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PERMISSION_MODULES } from '@ruiding/shared';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { shanghaiToday } from '../../api/src/lib/payment-status';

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
    body: JSON.stringify({ username: 'asset-root', displayName: '设备管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'asset-root', password: 'LocalDevPassw0rd!' }),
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

interface Fixture {
  orgId: number;
  orgId2: number;
  productId: number;
  contactId: number;
}

interface ContractFixture extends Fixture {
  contractId: number;
  contractItemId: number;
}

async function baseFixture(): Promise<Fixture> {
  const cookie = await adminCookie();
  const stamp = `${Date.now()}-${Math.random()}`;

  const orgResponse = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ type: 'university', name: `设备大学-${stamp}` }),
  });
  const orgId = ((await orgResponse.json()) as { data: { id: number } }).data.id;

  const org2Response = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ type: 'university', name: `设备大学B-${stamp}` }),
  });
  const orgId2 = ((await org2Response.json()) as { data: { id: number } }).data.id;

  const contact = await call('/api/v1/contacts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      name: `保管人-${stamp}`,
      confirmDuplicate: true,
      affiliation: { organizationUnitId: orgId, position: '教授', isPrimary: true, startDate: '2024-01-01' },
    }),
  });
  const contactId = ((await contact.json()) as { data: { id: number } }).data.id;

  const productResponse = await call('/api/v1/products', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      brand: `Brand${stamp}`,
      model: `M${stamp}`,
      name: '设备测试产品',
      category: '测试',
    }),
  });
  const productId = ((await productResponse.json()) as { data: { id: number } }).data.id;

  return { orgId, orgId2, productId, contactId };
}

async function signedContractFixture(): Promise<ContractFixture> {
  const data = await baseFixture();
  const cookie = await adminCookie();
  const stamp = `${Date.now()}-${Math.random()}`;

  const oppResponse = await call('/api/v1/opportunities', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ organizationUnitId: data.orgId, title: `设备商机-${stamp}`, source: 'outbound' }),
  });
  const oppId = ((await oppResponse.json()) as { data: { id: number } }).data.id;

  const contractResponse = await call('/api/v1/contracts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ title: `设备合同-${stamp}`, amountCents: 300000, opportunityIds: [oppId] }),
  });
  expect(contractResponse.status).toBe(201);
  const contractBody = (await contractResponse.json()) as { data: { id: number; rowVersion: number } };
  const contractId = contractBody.data.id;
  let rowVersion = contractBody.data.rowVersion;

  const parties = await call(`/api/v1/contracts/${contractId}/parties`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      parties: [
        { organizationUnitId: data.orgId, role: 'seller', nameSnapshot: '瑞顶虚构' },
        { organizationUnitId: data.orgId, role: 'buyer', nameSnapshot: '买方' },
        { organizationUnitId: data.orgId, role: 'end_user', nameSnapshot: '最终用户' },
      ],
      rowVersion,
    }),
  });
  expect(parties.status).toBe(200);
  rowVersion = ((await parties.json()) as { data: { rowVersion: number } }).data.rowVersion;

  const items = await call(`/api/v1/contracts/${contractId}/items`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      items: [
        {
          seqNo: 1,
          productId: data.productId,
          brandSnapshot: `Brand${stamp}`,
          modelSnapshot: `M${stamp}`,
          description: '主机三台（虚构）',
          quantity: 3,
          unitPriceCents: 100000,
          warrantyMonths: 12,
          warrantyStartRule: 'installation',
        },
      ],
      rowVersion,
    }),
  });
  expect(items.status).toBe(200);
  rowVersion = ((await items.json()) as { data: { rowVersion: number } }).data.rowVersion;

  const plan = await call(`/api/v1/contracts/${contractId}/payment-installments`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      items: [
        { seqNo: 1, name: '首期', dueDate: '2026-09-30', amountCents: 200000 },
        { seqNo: 2, name: '尾款', dueDate: '2026-12-31', amountCents: 100000 },
      ],
      rowVersion,
    }),
  });
  expect(plan.status).toBe(200);

  const beforeSign = await call(`/api/v1/contracts/${contractId}`, { headers: { Cookie: cookie } });
  rowVersion = ((await beforeSign.json()) as { data: { rowVersion: number } }).data.rowVersion;

  const sign = await call(`/api/v1/contracts/${contractId}/sign`, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      signDate: shanghaiToday(new Date().toISOString()),
      rowVersion,
      markLinkedOpportunitiesWon: false,
    }),
  });
  expect(sign.status).toBe(200);

  const signed = await call(`/api/v1/contracts/${contractId}`, { headers: { Cookie: cookie } });
  const contractItemId = ((await signed.json()) as { data: { items: Array<{ id: number }> } }).data.items[0]?.id;
  expect(contractItemId).toBeTruthy();

  return { ...data, contractId, contractItemId: contractItemId! };
}

describe('slice-4 asset module', () => {
  it('4B01/4B05: CRUD, competitor source and history on create', async () => {
    const data = await baseFixture();
    const cookie = await adminCookie();

    const created = await call('/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        sourceType: 'competitor',
        brand: 'CompX',
        model: 'CX-1',
        ownerOrganizationUnitId: data.orgId,
        installedOrganizationUnitId: data.orgId,
        custodianContactId: data.contactId,
        quantity: 1,
        serialNo: `SN-${Date.now()}`,
      }),
    });
    expect(created.status).toBe(201);
    const asset = (await created.json()) as {
      data: { id: number; sourceType: string; rowVersion: number; derived: { warrantyView: string } };
    };
    expect(asset.data.sourceType).toBe('competitor');

    const listed = await call('/api/v1/assets?q=CompX', { headers: { Cookie: cookie } });
    expect(listed.status).toBe(200);
    const listBody = (await listed.json()) as { data: { total: number } };
    expect(listBody.data.total).toBeGreaterThan(0);

    const patched = await call(`/api/v1/assets/${asset.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ remark: '竞品备注', rowVersion: asset.data.rowVersion }),
    });
    expect(patched.status).toBe(200);

    const history = await call(`/api/v1/assets/${asset.data.id}/history`, { headers: { Cookie: cookie } });
    expect(history.status).toBe(200);
    const historyBody = (await history.json()) as { data: { items: Array<{ eventType: string }> } };
    expect(historyBody.data.items.some((item) => item.eventType === 'created')).toBe(true);
  });

  it('4B02/4B03: generate from contract item, split without quantity loss', async () => {
    const data = await signedContractFixture();
    const cookie = await adminCookie();

    const generated = await call(`/api/v1/contract-items/${data.contractItemId}/generate-assets`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        quantity: 3,
        mode: 'batch',
        confirmEndUserOrganizationId: data.orgId,
      }),
    });
    expect(generated.status).toBe(201);
    const genBody = (await generated.json()) as {
      data: { createdIds: number[]; items: Array<{ id: number; quantity: number; sourceType: string }> };
    };
    expect(genBody.data.createdIds.length).toBe(1);
    expect(genBody.data.items[0]?.quantity).toBe(3);
    expect(genBody.data.items[0]?.sourceType).toBe('our_contract');

    const assetId = genBody.data.createdIds[0]!;
    const split = await call(`/api/v1/assets/${assetId}/split`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        quantities: [1, 1, 1],
        reason: '批量占位拆单',
        rowVersion: genBody.data.items[0]!.rowVersion,
      }),
    });
    expect(split.status).toBe(200);
    const splitBody = (await split.json()) as { data: { assetIds: number[]; items: Array<{ quantity: number }> } };
    expect(splitBody.data.assetIds.length).toBe(3);
    expect(splitBody.data.items.reduce((sum, item) => sum + item.quantity, 0)).toBe(3);
  });

  it('4B05/4B06/4B07: lifecycle events, warranty from installation, transfer keeps owner', async () => {
    const data = await signedContractFixture();
    const cookie = await adminCookie();

    const generated = await call(`/api/v1/contract-items/${data.contractItemId}/generate-assets`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ quantity: 1, mode: 'per_unit', confirmEndUserOrganizationId: data.orgId }),
    });
    const genBody = (await generated.json()) as {
      data: { items: Array<{ id: number; rowVersion: number; ownerOrganizationUnitId: number }> };
    };
    const asset = genBody.data.items[0]!;

    const delivery = await call(`/api/v1/assets/${asset.id}/record-delivery`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ date: '2026-01-15', rowVersion: asset.rowVersion }),
    });
    expect(delivery.status).toBe(200);
    const afterDelivery = (await delivery.json()) as { data: { rowVersion: number; lifecycleStatus: string } };
    expect(afterDelivery.data.lifecycleStatus).toBe('delivering');

    const install = await call(`/api/v1/assets/${asset.id}/record-installation`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ date: '2026-01-31', rowVersion: afterDelivery.data.rowVersion }),
    });
    expect(install.status).toBe(200);
    const afterInstall = (await install.json()) as {
      data: {
        rowVersion: number;
        warrantyStartDate: string | null;
        warrantyUntil: string | null;
        lifecycleStatus: string;
      };
    };
    expect(afterInstall.data.warrantyStartDate).toBe('2026-01-31');
    expect(afterInstall.data.warrantyUntil).toBe('2027-01-31');
    expect(afterInstall.data.lifecycleStatus).toBe('installing');

    const acceptance = await call(`/api/v1/assets/${asset.id}/record-acceptance`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ date: '2026-02-15', rowVersion: afterInstall.data.rowVersion }),
    });
    expect(acceptance.status).toBe(200);
    const afterAccept = (await acceptance.json()) as { data: { lifecycleStatus: string; rowVersion: number } };
    expect(afterAccept.data.lifecycleStatus).toBe('active');

    const transfer = await call(`/api/v1/assets/${asset.id}/transfer`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        toOrganizationUnitId: data.orgId2,
        custodianContactId: data.contactId,
        date: '2026-03-01',
        rowVersion: afterAccept.data.rowVersion,
      }),
    });
    expect(transfer.status).toBe(200);
    const transferred = (await transfer.json()) as {
      data: {
        ownerOrganizationUnitId: number;
        installedOrganizationUnitId: number;
        rowVersion: number;
      };
    };
    expect(transferred.data.ownerOrganizationUnitId).toBe(asset.ownerOrganizationUnitId);
    expect(transferred.data.installedOrganizationUnitId).toBe(data.orgId2);

    const history = await call(`/api/v1/assets/${asset.id}/history`, { headers: { Cookie: cookie } });
    const historyBody = (await history.json()) as { data: { items: Array<{ eventType: string }> } };
    expect(historyBody.data.items.map((item) => item.eventType)).toEqual(
      expect.arrayContaining(['delivery', 'installation', 'acceptance', 'transfer']),
    );
  });

  it('4B04: serial duplicate rejected with normalized comparison', async () => {
    const data = await baseFixture();
    const cookie = await adminCookie();
    const serial = `dup-${Date.now()}`;

    const first = await call('/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        sourceType: 'unknown',
        brand: 'BrandA',
        model: 'M1',
        serialNo: serial,
        ownerOrganizationUnitId: data.orgId,
        installedOrganizationUnitId: data.orgId,
      }),
    });
    expect(first.status).toBe(201);

    const dup = await call('/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        sourceType: 'unknown',
        brand: 'branda',
        model: 'M1',
        serialNo: ` ${serial.toUpperCase()} `,
        ownerOrganizationUnitId: data.orgId,
        installedOrganizationUnitId: data.orgId,
      }),
    });
    expect(dup.status).toBe(409);
    expect(((await dup.json()) as { error: { code: string } }).error.code).toBe('ASSET_SERIAL_DUPLICATE');
  });

  it('4B08: archive blocked by active service case', async () => {
    const data = await baseFixture();
    const cookie = await adminCookie();

    const created = await call('/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        sourceType: 'unknown',
        brand: 'SvcBrand',
        model: 'S1',
        ownerOrganizationUnitId: data.orgId,
        installedOrganizationUnitId: data.orgId,
      }),
    });
    const asset = (await created.json()) as { data: { id: number; rowVersion: number } };

    const serviceCase = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        assetId: asset.data.id,
        type: 'repair',
        subject: '无法开机',
        problemDescription: '开机无反应',
      }),
    });
    expect(serviceCase.status).toBe(201);

    const archive = await call(`/api/v1/assets/${asset.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: asset.data.rowVersion, reason: '测试归档' }),
    });
    expect(archive.status).toBe(409);
    expect(((await archive.json()) as { error: { code: string } }).error.code).toBe('ASSET_HAS_ACTIVE_SERVICE_CASES');
  });

  it('4B10: permission enforcement on asset APIs', async () => {
    const data = await baseFixture();
    const cookie = await adminCookie();
    const created = await call('/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        sourceType: 'unknown',
        brand: 'PermBrand',
        model: 'P1',
        ownerOrganizationUnitId: data.orgId,
        installedOrganizationUnitId: data.orgId,
      }),
    });
    const asset = (await created.json()) as { data: { id: number } };

    expect((await call('/api/v1/assets')).status).toBe(401);
    expect((await call(`/api/v1/assets/${asset.data.id}`)).status).toBe(401);

    const viewOnly = await limitedUser(cookie, 'asset.view.only', [
      { module: 'asset', canView: true, canEdit: false, canArchive: false },
    ]);
    expect((await call(`/api/v1/assets/${asset.data.id}`, { headers: { Cookie: viewOnly } })).status).toBe(200);
    expect(
      (
        await call('/api/v1/assets', {
          method: 'POST',
          headers: { Cookie: viewOnly },
          body: JSON.stringify({
            sourceType: 'unknown',
            brand: 'X',
            model: 'Y',
            ownerOrganizationUnitId: data.orgId,
            installedOrganizationUnitId: data.orgId,
          }),
        })
      ).status,
    ).toBe(403);
  });
});
