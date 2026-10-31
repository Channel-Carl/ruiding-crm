import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PERMISSION_MODULES } from '@ruiding/shared';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { shanghaiToday } from '../../api/src/lib/payment-status';

const origin = env.APP_ORIGIN;

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  return callWithDb(env.DB, path, init);
}

async function callWithDb(db: D1Database, path: string, init: RequestInit = {}): Promise<Response> {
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
    { ...env, DB: db },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

function dbWithBatchHook(
  hook: (statements: D1PreparedStatement[]) => Promise<void> | void,
): D1Database {
  const real = env.DB;
  return {
    prepare: ((query: string, ...values: unknown[]) =>
      real.prepare(query, ...values)) as D1Database['prepare'],
    batch: (async (statements: D1PreparedStatement[]) => {
      await hook(statements);
      return real.batch(statements);
    }) as D1Database['batch'],
  } as unknown as D1Database;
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
      username: 'asset-root',
      displayName: '设备管理员',
      password: 'LocalDevPassw0rd!',
    }),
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
      affiliation: {
        organizationUnitId: orgId,
        position: '教授',
        isPrimary: true,
        startDate: '2024-01-01',
      },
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
      inventoryMode: 'serial',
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
    body: JSON.stringify({
      organizationUnitId: data.orgId,
      title: `设备商机-${stamp}`,
      source: 'outbound',
    }),
  });
  const oppId = ((await oppResponse.json()) as { data: { id: number } }).data.id;

  const contractResponse = await call('/api/v1/contracts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      title: `设备合同-${stamp}`,
      amountCents: 300000,
      opportunityIds: [oppId],
    }),
  });
  expect(contractResponse.status).toBe(201);
  const contractBody = (await contractResponse.json()) as {
    data: { id: number; rowVersion: number };
  };
  const contractId = contractBody.data.id;
  let rowVersion = contractBody.data.rowVersion;

  const parties = await call(`/api/v1/contracts/${contractId}/parties`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      parties: [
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
  const contractItemId = ((await signed.json()) as { data: { items: Array<{ id: number }> } }).data
    .items[0]?.id;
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
      data: {
        id: number;
        sourceType: string;
        rowVersion: number;
        derived: { warrantyView: string };
      };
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

    const history = await call(`/api/v1/assets/${asset.data.id}/history`, {
      headers: { Cookie: cookie },
    });
    expect(history.status).toBe(200);
    const historyBody = (await history.json()) as { data: { items: Array<{ eventType: string }> } };
    expect(historyBody.data.items.some((item) => item.eventType === 'created')).toBe(true);
  });

  it('4B02/4B03: sign auto-generates placeholders, guards duplicates and splits without quantity loss', async () => {
    const data = await signedContractFixture();
    const cookie = await adminCookie();

    // Sign already generated per-unit placeholder assets covering the whole line.
    const seededRows = await env.DB.prepare(
      "SELECT id, quantity FROM asset WHERE contract_item_id = ? AND archived_at IS NULL AND source_type = 'our_contract'",
    )
      .bind(data.contractItemId)
      .all<{ id: number; quantity: number }>();
    expect(seededRows.results.length).toBe(3);
    expect(seededRows.results.reduce((sum, row) => sum + row.quantity, 0)).toBe(3);

    const byContract = await call(`/api/v1/assets?contractId=${data.contractId}`, {
      headers: { Cookie: cookie },
    });
    expect(byContract.status).toBe(200);
    const byContractBody = (await byContract.json()) as {
      data: {
        total: number;
        items: Array<{ contractItemId: number | null; serialNo: string | null }>;
      };
    };
    expect(byContractBody.data.total).toBe(3);
    expect(
      byContractBody.data.items.every((row) => row.contractItemId === data.contractItemId),
    ).toBe(true);

    const firstAsset = await env.DB.prepare(
      'SELECT id, row_version FROM asset WHERE contract_item_id = ? AND archived_at IS NULL ORDER BY id LIMIT 1',
    )
      .bind(data.contractItemId)
      .first<{ id: number; row_version: number }>();
    const patchedSerial = await call(`/api/v1/assets/${firstAsset!.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ serialNo: 'SN-CONTRACT-001', rowVersion: firstAsset!.row_version }),
    });
    expect(patchedSerial.status).toBe(200);

    // Manual regeneration beyond the line quantity is rejected.
    const regenerated = await call(
      `/api/v1/contract-items/${data.contractItemId}/generate-assets`,
      {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          quantity: 3,
          mode: 'batch',
          confirmEndUserOrganizationId: data.orgId,
        }),
      },
    );
    expect(regenerated.status).toBe(409);
    expect(((await regenerated.json()) as { error: { code: string } }).error.code).toBe(
      'ASSET_CONTRACT_QUANTITY_EXCEEDED',
    );

    // Split coverage on a multi-unit manual asset: totals are conserved exactly once.
    const created = await call('/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        sourceType: 'unknown',
        brand: 'SplitBrand',
        model: 'SM-1',
        ownerOrganizationUnitId: data.orgId,
        installedOrganizationUnitId: data.orgId,
        quantity: 3,
      }),
    });
    expect(created.status).toBe(201);
    const manual = (await created.json()) as {
      data: { id: number; quantity: number; sourceType: string; rowVersion: number };
    };
    expect(manual.data.sourceType).toBe('unknown');

    const split = await call(`/api/v1/assets/${manual.data.id}/split`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        quantities: [1, 1, 1],
        reason: '批量占位拆单',
        rowVersion: manual.data.rowVersion,
      }),
    });
    expect(split.status).toBe(200);
    const splitBody = (await split.json()) as {
      data: { assetIds: number[]; items: Array<{ quantity: number }> };
    };
    expect(splitBody.data.assetIds.length).toBe(3);
    expect(splitBody.data.items.reduce((sum, item) => sum + item.quantity, 0)).toBe(3);
  });

  it('4B05/4B06/4B07: lifecycle events, warranty from installation, transfer keeps owner', async () => {
    const data = await signedContractFixture();
    const cookie = await adminCookie();

    const seededRow = await env.DB.prepare(
      'SELECT id, row_version, owner_organization_unit_id FROM asset WHERE contract_item_id = ? AND archived_at IS NULL ORDER BY id LIMIT 1',
    )
      .bind(data.contractItemId)
      .first<{ id: number; row_version: number; owner_organization_unit_id: number }>();
    expect(seededRow).toBeTruthy();
    const asset = {
      id: seededRow!.id,
      rowVersion: seededRow!.row_version,
      ownerOrganizationUnitId: seededRow!.owner_organization_unit_id,
    };

    const delivery = await call(`/api/v1/assets/${asset.id}/record-delivery`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ date: '2026-01-15', rowVersion: asset.rowVersion }),
    });
    expect(delivery.status).toBe(200);
    const afterDelivery = (await delivery.json()) as {
      data: { rowVersion: number; lifecycleStatus: string };
    };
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
    const afterAccept = (await acceptance.json()) as {
      data: { lifecycleStatus: string; rowVersion: number };
    };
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

    const history = await call(`/api/v1/assets/${asset.id}/history`, {
      headers: { Cookie: cookie },
    });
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
    expect(((await dup.json()) as { error: { code: string } }).error.code).toBe(
      'ASSET_SERIAL_DUPLICATE',
    );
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

    const contactResponse = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: '售后必填测试联系人' }),
    });
    expect(contactResponse.status).toBe(201);
    const contactId = ((await contactResponse.json()) as { data: { id: number } }).data.id;
    const serviceCase = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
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
    expect(((await archive.json()) as { error: { code: string } }).error.code).toBe(
      'ASSET_HAS_ACTIVE_SERVICE_CASES',
    );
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
    expect(
      (await call(`/api/v1/assets/${asset.data.id}`, { headers: { Cookie: viewOnly } })).status,
    ).toBe(200);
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

  async function contractRowVersion(cookie: string, contractId: number): Promise<number> {
    const response = await call(`/api/v1/contracts/${contractId}`, { headers: { Cookie: cookie } });
    return ((await response.json()) as { data: { rowVersion: number } }).data.rowVersion;
  }

  async function startPerforming(cookie: string, contractId: number): Promise<number> {
    const started = await call(`/api/v1/contracts/${contractId}/start-performance`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: await contractRowVersion(cookie, contractId) }),
    });
    expect(started.status).toBe(200);
    return ((await started.json()) as { data: { rowVersion: number } }).data.rowVersion;
  }

  async function settleAllInstallments(cookie: string, contractId: number): Promise<void> {
    const listed = await call(`/api/v1/contracts/${contractId}/payment-installments`, {
      headers: { Cookie: cookie },
    });
    const items = (
      (await listed.json()) as { data: { items: Array<{ id: number; outstandingCents: number }> } }
    ).data.items;
    for (const item of items) {
      if (item.outstandingCents <= 0) continue;
      const receipt = await call(`/api/v1/payment-installments/${item.id}/receipts`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          receivedDate: shanghaiToday(new Date().toISOString()),
          amountCents: item.outstandingCents,
          method: 'bank_transfer',
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      expect(receipt.status).toBe(201);
    }
  }

  it('completion check lists missing business information and requires contract edit permission', async () => {
    const cookie = await adminCookie();
    const { productId } = await baseFixture();
    const created = await call('/api/v1/contracts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ amountCents: 100 }),
    });
    expect(created.status).toBe(201);
    const contract = (await created.json()) as { data: { id: number; rowVersion: number } };
    const items = await call(`/api/v1/contracts/${contract.data.id}/items`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion: contract.data.rowVersion,
        items: [{ seqNo: 1, productId, quantity: 1, unitPriceCents: 100 }],
      }),
    });
    expect(items.status).toBe(200);

    const checked = await call(`/api/v1/contracts/${contract.data.id}/completion-check`, {
      headers: { Cookie: cookie },
    });
    expect(checked.status).toBe(200);
    const body = (await checked.json()) as {
      data: {
        isComplete: boolean;
        missingItems: Array<{ key: string }>;
        payment: { settled: boolean; outstandingCents: number };
      };
    };
    expect(body.data.isComplete).toBe(false);
    expect(body.data.payment).toMatchObject({ settled: false, outstandingCents: 100 });
    expect(new Set(body.data.missingItems.map((item) => item.key))).toEqual(
      new Set([
        'title',
        'buyer',
        'end_user',
        'opportunity',
        'item_fields',
        'shipment',
        'warranty_start',
        'warranty_end',
        'asset_serial_no',
        'payment_settlement',
      ]),
    );

    const viewOnly = await limitedUser(cookie, 'contract.completion.check.view', [
      { module: 'contract', canView: true, canEdit: false, canArchive: false },
    ]);
    expect(
      (
        await call(`/api/v1/contracts/${contract.data.id}/completion-check`, {
          headers: { Cookie: viewOnly },
        })
      ).status,
    ).toBe(403);
  });

  it('completion check clears when business information is complete and reports partial serial numbers', async () => {
    const data = await signedContractFixture();
    const cookie = await adminCookie();
    let rowVersion = await contractRowVersion(cookie, data.contractId);

    await env.DB.prepare(
      `
      INSERT INTO delivery_order (
        delivery_no, contract_id, status, carrier_name, tracking_no, shipped_date,
        shipping_address, recipient_name, recipient_phone, row_version, created_at, updated_at
      ) VALUES (
        'DO-CHECK-001', ?, 'shipped', '顺丰', 'SF-CHECK-001', '2026-01-15',
        '北京市海淀区测试路 1 号', '测试收件人', '13800000000', 1,
        '2026-01-15T00:00:00.000Z', '2026-01-15T00:00:00.000Z'
      )
    `,
    )
      .bind(data.contractId)
      .run();

    const warranty = await call(`/api/v1/contracts/${data.contractId}/warranty`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion,
        warrantyStart: '2026-01-15',
        warrantyEnd: '2027-01-15',
      }),
    });
    expect(warranty.status).toBe(200);

    const assets = await env.DB.prepare(
      'SELECT id, row_version FROM asset WHERE contract_item_id = ? AND archived_at IS NULL ORDER BY id',
    )
      .bind(data.contractItemId)
      .all<{ id: number; row_version: number }>();
    expect(assets.results).toHaveLength(3);
    for (const [index, asset] of assets.results.entries()) {
      if (index === assets.results.length - 1) continue;
      const patched = await call(`/api/v1/assets/${asset.id}`, {
        method: 'PATCH',
        headers: { Cookie: cookie },
        body: JSON.stringify({ serialNo: `SN-CHECK-${index + 1}`, rowVersion: asset.row_version }),
      });
      expect(patched.status).toBe(200);
    }

    const partial = await call(`/api/v1/contracts/${data.contractId}/completion-check`, {
      headers: { Cookie: cookie },
    });
    expect(partial.status).toBe(200);
    const partialBody = (await partial.json()) as {
      data: { missingItems: Array<{ key: string; label: string }>; payment: { settled: boolean } };
    };
    expect(partialBody.data.missingItems).toContainEqual({
      key: 'asset_serial_no',
      label: '设备序列号（1 台未填写）',
    });
    expect(partialBody.data.payment.settled).toBe(false);

    const lastAsset = assets.results.at(-1)!;
    const patchedLast = await call(`/api/v1/assets/${lastAsset.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ serialNo: 'SN-CHECK-3', rowVersion: lastAsset.row_version }),
    });
    expect(patchedLast.status).toBe(200);
    await settleAllInstallments(cookie, data.contractId);

    const complete = await call(`/api/v1/contracts/${data.contractId}/completion-check`, {
      headers: { Cookie: cookie },
    });
    expect(complete.status).toBe(200);
    const completeBody = (await complete.json()) as {
      data: { isComplete: boolean; missingItems: unknown[]; payment: { settled: boolean } };
    };
    expect(completeBody.data).toMatchObject({ isComplete: true, payment: { settled: true } });
    expect(completeBody.data.missingItems).toEqual([]);
  });

  it('4E02: complete succeeds when payment is settled even if assets are not accepted', async () => {
    const data = await signedContractFixture();
    const cookie = await adminCookie();
    await startPerforming(cookie, data.contractId);
    await settleAllInstallments(cookie, data.contractId);

    const completed = await call(`/api/v1/contracts/${data.contractId}/complete`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: await contractRowVersion(cookie, data.contractId) }),
    });
    expect(completed.status).toBe(200);
    expect(((await completed.json()) as { data: { status: string } }).data.status).toBe(
      'completed',
    );
    const audit = await env.DB.prepare(
      "SELECT action FROM audit_log WHERE entity_type='contract' AND entity_id=? AND action LIKE 'contract.complete%' ORDER BY id DESC LIMIT 1",
    )
      .bind(data.contractId)
      .first<{ action: string }>();
    expect(audit?.action).toBe('contract.complete');
  });

  it('4E02: complete blocks unsettled payment unless admin overrides', async () => {
    const data = await signedContractFixture();
    const cookie = await adminCookie();
    const rowVersion = await startPerforming(cookie, data.contractId);

    const blocked = await call(`/api/v1/contracts/${data.contractId}/complete`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion }),
    });
    expect(blocked.status).toBe(409);
    expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe(
      'CONTRACT_HAS_EFFECTIVE_RECEIPTS',
    );

    const editor = await limitedUser(cookie, 'contract.complete.editor', [
      { module: 'contract', canView: true, canEdit: true, canArchive: false },
    ]);
    const editorBlocked = await call(`/api/v1/contracts/${data.contractId}/complete`, {
      method: 'POST',
      headers: { Cookie: editor },
      body: JSON.stringify({
        rowVersion: await contractRowVersion(cookie, data.contractId),
        completionNote: '销售想提前关闭',
        overrideUnmetConditions: true,
      }),
    });
    expect(editorBlocked.status).toBe(409);
    expect(((await editorBlocked.json()) as { error: { code: string } }).error.code).toBe(
      'CONTRACT_HAS_EFFECTIVE_RECEIPTS',
    );

    const overridden = await call(`/api/v1/contracts/${data.contractId}/complete`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion: await contractRowVersion(cookie, data.contractId),
        completionNote: '客户同意尾款线下结清，管理员提前关闭',
        overrideUnmetConditions: true,
      }),
    });
    expect(overridden.status).toBe(200);
    expect(((await overridden.json()) as { data: { status: string } }).data.status).toBe(
      'completed',
    );
    const audit = await env.DB.prepare(
      "SELECT action FROM audit_log WHERE entity_type='contract' AND entity_id=? AND action LIKE 'contract.complete%' ORDER BY id DESC LIMIT 1",
    )
      .bind(data.contractId)
      .first<{ action: string }>();
    expect(audit?.action).toBe('contract.complete_override');
  });

  it('4E02: complete succeeds when generated assets are accepted and payment is settled', async () => {
    const data = await signedContractFixture();
    const cookie = await adminCookie();
    await startPerforming(cookie, data.contractId);
    await settleAllInstallments(cookie, data.contractId);

    // Sign auto-generated the placeholders; walk each through the lifecycle.
    const seededRows = await env.DB.prepare(
      'SELECT id, row_version FROM asset WHERE contract_item_id = ? AND archived_at IS NULL ORDER BY id',
    )
      .bind(data.contractItemId)
      .all<{ id: number; row_version: number }>();
    expect(seededRows.results.length).toBe(3);

    for (const row of seededRows.results) {
      const delivery = await call(`/api/v1/assets/${row.id}/record-delivery`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ date: '2026-01-15', rowVersion: row.row_version }),
      });
      const afterDelivery = (await delivery.json()) as { data: { rowVersion: number } };
      const install = await call(`/api/v1/assets/${row.id}/record-installation`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ date: '2026-01-16', rowVersion: afterDelivery.data.rowVersion }),
      });
      const afterInstall = (await install.json()) as { data: { rowVersion: number } };
      const acceptance = await call(`/api/v1/assets/${row.id}/record-acceptance`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ date: '2026-01-17', rowVersion: afterInstall.data.rowVersion }),
      });
      expect(acceptance.status).toBe(200);
    }

    const completed = await call(`/api/v1/contracts/${data.contractId}/complete`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: await contractRowVersion(cookie, data.contractId) }),
    });
    expect(completed.status).toBe(200);
    expect(((await completed.json()) as { data: { status: string } }).data.status).toBe(
      'completed',
    );
    const audit = await env.DB.prepare(
      "SELECT action FROM audit_log WHERE entity_type='contract' AND entity_id=? AND action LIKE 'contract.complete%' ORDER BY id DESC LIMIT 1",
    )
      .bind(data.contractId)
      .first<{ action: string }>();
    expect(audit?.action).toBe('contract.complete');
  });

  it('stale split does not duplicate quantity when row_version changes in the batch window', async () => {
    const data = await signedContractFixture();
    const cookie = await adminCookie();

    // A manual multi-unit asset keeps the split race deterministic.
    const created = await call('/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        sourceType: 'unknown',
        brand: 'RaceBrand',
        model: 'RM-3',
        ownerOrganizationUnitId: data.orgId,
        installedOrganizationUnitId: data.orgId,
        quantity: 3,
      }),
    });
    expect(created.status).toBe(201);
    const manual = (await created.json()) as { data: { id: number; rowVersion: number } };
    const assetId = manual.data.id;
    const rowVersion = manual.data.rowVersion;

    const hooked = dbWithBatchHook(async () => {
      await env.DB.prepare('UPDATE asset SET row_version = row_version + 1 WHERE id = ?')
        .bind(assetId)
        .run();
    });
    const split = await callWithDb(hooked, `/api/v1/assets/${assetId}/split`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ quantities: [1, 1, 1], reason: '并发拆分', rowVersion }),
    });
    expect(split.status).toBe(409);
    expect(((await split.json()) as { error: { code: string } }).error.code).toBe('STALE_WRITE');

    const remaining = await env.DB.prepare(
      'SELECT COUNT(*) AS count, COALESCE(SUM(quantity),0) AS qty FROM asset WHERE id = ? AND archived_at IS NULL',
    )
      .bind(assetId)
      .first<{ count: number; qty: number }>();
    expect(remaining?.count).toBe(1);
    expect(remaining?.qty).toBe(3);
  });

  it('stale payment plan replace does not rewrite installments', async () => {
    const cookie = await adminCookie();
    const created = await call('/api/v1/contracts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ title: `计划并发-${Date.now()}`, amountCents: 300000 }),
    });
    const contract = (await created.json()) as { data: { id: number; rowVersion: number } };
    const firstPlan = await call(`/api/v1/contracts/${contract.data.id}/payment-installments`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        items: [{ seqNo: 1, name: '原计划', dueDate: '2026-09-30', amountCents: 300000 }],
        rowVersion: contract.data.rowVersion,
      }),
    });
    expect(firstPlan.status).toBe(200);
    const afterPlan = (await firstPlan.json()) as { data: { items: Array<{ name: string }> } };
    expect(afterPlan.data.items[0]?.name).toBe('原计划');
    const version = await contractRowVersion(cookie, contract.data.id);

    const hooked = dbWithBatchHook(async () => {
      await env.DB.prepare('UPDATE contract SET row_version = row_version + 1 WHERE id = ?')
        .bind(contract.data.id)
        .run();
    });
    const replaced = await callWithDb(
      hooked,
      `/api/v1/contracts/${contract.data.id}/payment-installments`,
      {
        method: 'PUT',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          items: [{ seqNo: 1, name: '抢写计划', dueDate: '2026-10-31', amountCents: 300000 }],
          rowVersion: version,
        }),
      },
    );
    expect(replaced.status).toBe(409);
    expect(((await replaced.json()) as { error: { code: string } }).error.code).toBe('STALE_WRITE');
    const names = await env.DB.prepare(
      'SELECT name FROM payment_installment WHERE contract_id = ? ORDER BY seq_no',
    )
      .bind(contract.data.id)
      .all<{ name: string }>();
    expect(names.results.map((row) => row.name)).toEqual(['原计划']);
  });

  it('returns asset aggregations grouped by contract and device', async () => {
    const cookie = await adminCookie();
    const signed = await signedContractFixture();

    const response = await call('/api/v1/assets/aggregations', { headers: { Cookie: cookie } });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        totalUnits: number;
        byContract: Array<{ contractId: number | null; unitCount: number }>;
        byDevice: Array<{ brand: string; model: string; unitCount: number }>;
      };
    };
    expect(body.data.totalUnits).toBeGreaterThanOrEqual(1);
    expect(body.data.byContract.some((row) => row.contractId === signed.contractId)).toBe(true);
    expect(body.data.byDevice.length).toBeGreaterThan(0);

    const filtered = await call(`/api/v1/assets/aggregations?contractId=${signed.contractId}`, {
      headers: { Cookie: cookie },
    });
    expect(filtered.status).toBe(200);
    const filteredBody = (await filtered.json()) as {
      data: { totalUnits: number; contractCount: number };
    };
    expect(filteredBody.data.totalUnits).toBeGreaterThanOrEqual(1);
    expect(filteredBody.data.contractCount).toBe(1);
  });
});
