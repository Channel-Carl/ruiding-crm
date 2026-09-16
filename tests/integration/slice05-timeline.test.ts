import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PERMISSION_MODULES } from '@ruiding/shared';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const origin = env.APP_ORIGIN;

type TimelinePayload = {
  data: {
    items: Array<{
      eventId: string;
      eventType: string;
      sourceEntity: { type: string; id: number };
      isVoided?: boolean;
    }>;
    nextCursor: string | null;
  };
};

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
      username: 'tl-root',
      displayName: '时间轴管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'tl-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

async function timeline(
  cookie: string,
  entityType: string,
  entityId: number,
  query = '',
): Promise<TimelinePayload['data']> {
  const response = await call(
    `/api/v1/timeline?entityType=${entityType}&entityId=${entityId}${query}`,
    { headers: { Cookie: cookie } },
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as TimelinePayload).data;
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
  const createdBody = (await created.json()) as { data: { id: number; rowVersion: number } };
  const permRes = await call(`/api/v1/system/accounts/${createdBody.data.id}/permissions`, {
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
  expect(permRes.status).toBe(200);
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

async function baseFixture() {
  const cookie = await adminCookie();
  const stamp = `${Date.now()}-${Math.random()}`;

  const parentOrg = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ type: 'university', name: `时间轴大学-${stamp}` }),
  });
  const parentOrgId = ((await parentOrg.json()) as { data: { id: number } }).data.id;

  const childOrg = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ type: 'college', name: `时间轴学院-${stamp}`, parentId: parentOrgId }),
  });
  const childOrgId = ((await childOrg.json()) as { data: { id: number } }).data.id;

  const contact = await call('/api/v1/contacts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      name: `时间轴老师-${stamp}`,
      confirmDuplicate: true,
      affiliation: {
        organizationUnitId: parentOrgId,
        position: '教授',
        isPrimary: true,
        startDate: '2024-01-01',
      },
    }),
  });
  const contactId = ((await contact.json()) as { data: { id: number } }).data.id;

  const opp = await call('/api/v1/opportunities', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      organizationUnitId: parentOrgId,
      title: `时间轴商机-${stamp}`,
      source: 'outbound',
    }),
  });
  const oppBody = (await opp.json()) as { data: { id: number; rowVersion: number } };
  const oppId = oppBody.data.id;

  await call(`/api/v1/opportunities/${oppId}/stakeholders`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      rowVersion: oppBody.data.rowVersion,
      items: [
        { contactId, roles: ['decision_maker'], influenceLevel: 'high', attitude: 'supportive' },
      ],
    }),
  });

  const asset = await call('/api/v1/assets', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      sourceType: 'unknown',
      brand: `TLBrand-${stamp}`,
      model: 'TL-1',
      ownerOrganizationUnitId: parentOrgId,
      installedOrganizationUnitId: childOrgId,
      custodianContactId: contactId,
    }),
  });
  const assetId = ((await asset.json()) as { data: { id: number } }).data.id;

  const serviceCase = await call('/api/v1/service-cases', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      assetId,
      type: 'repair',
      subject: '时间轴售后',
      problemDescription: '测试故障',
      reportedByContactId: contactId,
    }),
  });
  const serviceCaseId = ((await serviceCase.json()) as { data: { id: number } }).data.id;

  const product = await call('/api/v1/products', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      brand: `TLB-${stamp}`,
      model: `TLM-${stamp}`,
      name: '时间轴产品',
      category: '测试',
      inventoryMode: 'serial',
    }),
  });
  const productId = ((await product.json()) as { data: { id: number } }).data.id;

  const contract = await call('/api/v1/contracts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      title: `时间轴合同-${stamp}`,
      amountCents: 100000,
      opportunityIds: [oppId],
    }),
  });
  const contractBody = (await contract.json()) as { data: { id: number; rowVersion: number } };
  const contractId = contractBody.data.id;

  await call(`/api/v1/contracts/${contractId}/parties`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      parties: [
        { organizationUnitId: parentOrgId, role: 'buyer', nameSnapshot: '买方' },
        { organizationUnitId: parentOrgId, role: 'end_user', nameSnapshot: '用户' },
      ],
      rowVersion: contractBody.data.rowVersion,
    }),
  });

  return {
    cookie,
    parentOrgId,
    childOrgId,
    contactId,
    oppId,
    assetId,
    serviceCaseId,
    contractId,
    productId,
  };
}

describe('slice-5B unified timeline', () => {
  it('5B01: organization_unit root returns aggregated events', async () => {
    const fx = await baseFixture();
    await call('/api/v1/activities', {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        type: 'visit',
        occurredAt: '2026-08-20T08:00:00.000Z',
        organizationUnitId: fx.parentOrgId,
        subject: '机构拜访',
        content: '正文',
      }),
    });
    const data = await timeline(fx.cookie, 'organization_unit', fx.parentOrgId);
    expect(data.items.some((event) => event.eventType === 'activity')).toBe(true);
    expect(data.items.some((event) => event.eventType === 'contract_created')).toBe(true);
    expect(data.items.every((event) => event.sourceEntity?.id)).toBe(true);
  });

  it('5B01: contact root returns stakeholder-linked opportunity events', async () => {
    const fx = await baseFixture();
    const refreshed = await call(`/api/v1/opportunities/${fx.oppId}`, {
      headers: { Cookie: fx.cookie },
    });
    const rowVersion = ((await refreshed.json()) as { data: { rowVersion: number } }).data
      .rowVersion;
    await call(`/api/v1/opportunities/${fx.oppId}/change-stage`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ toStage: 'need_confirmed', rowVersion, procurementNeedIdNote: '' }),
    });
    const data = await timeline(fx.cookie, 'contact', fx.contactId);
    expect(data.items.some((event) => event.eventType === 'opportunity_stage')).toBe(true);
    expect(data.items.some((event) => event.eventType === 'service_case_created')).toBe(true);
  });

  it('5B01: opportunity root returns stage history', async () => {
    const fx = await baseFixture();
    const data = await timeline(fx.cookie, 'opportunity', fx.oppId);
    expect(data.items.some((event) => event.eventType === 'opportunity_created')).toBe(true);
  });

  it('5B01: contract root returns creation event', async () => {
    const fx = await baseFixture();
    const data = await timeline(fx.cookie, 'contract', fx.contractId);
    expect(data.items.some((event) => event.eventType === 'contract_created')).toBe(true);
  });

  it('5B01: asset root returns lifecycle events', async () => {
    const fx = await baseFixture();
    const data = await timeline(fx.cookie, 'asset', fx.assetId);
    expect(data.items.some((event) => event.eventType === 'asset_created')).toBe(true);
    expect(data.items.some((event) => event.eventType === 'service_case_created')).toBe(true);
  });

  it('5B01: service_case root returns lifecycle events', async () => {
    const fx = await baseFixture();
    const data = await timeline(fx.cookie, 'service_case', fx.serviceCaseId);
    expect(data.items.some((event) => event.eventType === 'service_case_created')).toBe(true);
  });

  it('5B02: duplicate contract party rows dedupe to one contract_created event', async () => {
    const fx = await baseFixture();
    const data = await timeline(fx.cookie, 'organization_unit', fx.parentOrgId);
    const created = data.items.filter(
      (event) => event.eventType === 'contract_created' && event.sourceEntity.id === fx.contractId,
    );
    expect(created.length).toBe(1);
    const ids = data.items.map((event) => event.eventId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('5B03: cursor pagination returns stable pages without duplicates', async () => {
    const fx = await baseFixture();
    for (const occurredAt of [
      '2026-08-21T01:00:00.000Z',
      '2026-08-22T01:00:00.000Z',
      '2026-08-23T01:00:00.000Z',
    ]) {
      await call('/api/v1/activities', {
        method: 'POST',
        headers: { Cookie: fx.cookie },
        body: JSON.stringify({
          type: 'visit',
          occurredAt,
          opportunityId: fx.oppId,
          subject: `分页-${occurredAt}`,
          content: '正文',
        }),
      });
    }
    const page1 = await timeline(fx.cookie, 'opportunity', fx.oppId, '&limit=2');
    expect(page1.items.length).toBe(2);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await timeline(
      fx.cookie,
      'opportunity',
      fx.oppId,
      `&limit=50&cursor=${encodeURIComponent(page1.nextCursor ?? '')}`,
    );
    const seen = new Set([
      ...page1.items.map((item) => item.eventId),
      ...page2.items.map((item) => item.eventId),
    ]);
    expect(seen.size).toBe(page1.items.length + page2.items.length);
  });

  it('5B04: timeline route rejects opportunity root without opportunity permission', async () => {
    const fx = await baseFixture();
    const limitedCookie = await limitedUser(fx.cookie, `tl-limited-${Date.now()}`, [
      { module: 'work', canView: true, canEdit: false, canArchive: false },
      { module: 'opportunity', canView: false, canEdit: false, canArchive: false },
    ]);
    const response = await call(
      `/api/v1/timeline?entityType=opportunity&entityId=${fx.oppId}&limit=50`,
      { headers: { Cookie: limitedCookie } },
    );
    expect(response.status).toBe(403);
  });

  it('U-18: org timeline works without work module permission', async () => {
    const fx = await baseFixture();
    const limitedCookie = await limitedUser(fx.cookie, `tl-org-${Date.now()}`, [
      { module: 'customer_map', canView: true, canEdit: false, canArchive: false },
      { module: 'work', canView: false, canEdit: false, canArchive: false },
    ]);
    const response = await call(
      `/api/v1/timeline?entityType=organization_unit&entityId=${fx.parentOrgId}&limit=10`,
      { headers: { Cookie: limitedCookie } },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { items: unknown[] } };
    expect(Array.isArray(body.data.items)).toBe(true);
  });

  it('U-18: contact timeline uses customer_map permission', async () => {
    const fx = await baseFixture();
    const limitedCookie = await limitedUser(fx.cookie, `tl-contact-${Date.now()}`, [
      { module: 'customer_map', canView: true, canEdit: false, canArchive: false },
    ]);
    const response = await call(
      `/api/v1/timeline?entityType=contact&entityId=${fx.contactId}&limit=10`,
      { headers: { Cookie: limitedCookie } },
    );
    expect(response.status).toBe(200);
  });

  it('U-18: research permission includes merged opportunity events', async () => {
    const fx = await baseFixture();
    const limitedCookie = await limitedUser(fx.cookie, `tl-research-${Date.now()}`, [
      { module: 'research', canView: true, canEdit: false, canArchive: false },
    ]);
    const response = await call(
      `/api/v1/timeline?entityType=opportunity&entityId=${fx.oppId}&limit=10`,
      { headers: { Cookie: limitedCookie } },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { items: Array<{ eventType: string }> };
    };
    expect(body.data.items.some((item) => item.eventType === 'opportunity_created')).toBe(true);
  });

  it('5B05: includeSubtree aggregates child org activities by default', async () => {
    const fx = await baseFixture();
    await call('/api/v1/activities', {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        type: 'visit',
        occurredAt: '2026-08-19T08:00:00.000Z',
        organizationUnitId: fx.childOrgId,
        subject: '子学院拜访',
        content: '正文',
      }),
    });
    const withSubtree = await timeline(fx.cookie, 'organization_unit', fx.parentOrgId, '&limit=50');
    expect(withSubtree.items.some((event) => event.title.includes('子学院拜访'))).toBe(true);

    const withoutSubtree = await timeline(
      fx.cookie,
      'organization_unit',
      fx.parentOrgId,
      '&includeSubtree=false&limit=50',
    );
    expect(withoutSubtree.items.some((event) => event.title.includes('子学院拜访'))).toBe(false);
  });

  it('5B06: voided service action is marked isVoided', async () => {
    const fx = await baseFixture();
    const diagnosing = await call(`/api/v1/service-cases/${fx.serviceCaseId}/change-status`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        toStatus: 'diagnosing',
        rowVersion: (
          (await (
            await call(`/api/v1/service-cases/${fx.serviceCaseId}`, {
              headers: { Cookie: fx.cookie },
            })
          ).json()) as {
            data: { rowVersion: number };
          }
        ).data.rowVersion,
      }),
    });
    expect(diagnosing.status).toBe(200);
    const inProgress = await call(`/api/v1/service-cases/${fx.serviceCaseId}/change-status`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        toStatus: 'in_progress',
        rowVersion: ((await diagnosing.json()) as { data: { rowVersion: number } }).data.rowVersion,
      }),
    });
    expect(inProgress.status).toBe(200);
    const inProgressRowVersion = (
      (await inProgress.json()) as { data: { rowVersion: number } }
    ).data.rowVersion;

    const action = await call(`/api/v1/service-cases/${fx.serviceCaseId}/actions`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        rowVersion: inProgressRowVersion,
        actionAt: '2026-08-24T11:00:00.000Z',
        actionType: 'remote',
        description: '远程排查',
      }),
    });
    expect(action.status).toBe(201);
    const actionId = ((await action.json()) as { data: { items: Array<{ id: number }> } }).data
      .items[0]?.id;
    expect(actionId).toBeTruthy();
    const afterAction = await call(`/api/v1/service-cases/${fx.serviceCaseId}`, {
      headers: { Cookie: fx.cookie },
    });
    const actionRowVersion = (
      (await afterAction.json()) as { data: { rowVersion: number } }
    ).data.rowVersion;

    const voided = await call(`/api/v1/service-actions/${actionId}/void`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ rowVersion: actionRowVersion, reason: '重复录入' }),
    });
    expect(voided.status).toBe(200);

    const data = await timeline(fx.cookie, 'service_case', fx.serviceCaseId, '&limit=50');
    const voidedEvent = data.items.find(
      (event) => event.eventType === 'service_action' && event.sourceEntity.id === actionId,
    );
    expect(voidedEvent?.isVoided).toBe(true);
  });

  it('5B06: voided payment receipt is marked isVoided', async () => {
    const fx = await baseFixture();
    const detail = await call(`/api/v1/contracts/${fx.contractId}`, {
      headers: { Cookie: fx.cookie },
    });
    let rowVersion = ((await detail.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const parties = await call(`/api/v1/contracts/${fx.contractId}/parties`, {
      method: 'PUT',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        parties: [
          { organizationUnitId: fx.parentOrgId, role: 'buyer', nameSnapshot: '买方' },
          { organizationUnitId: fx.parentOrgId, role: 'end_user', nameSnapshot: '用户' },
        ],
        rowVersion,
      }),
    });
    rowVersion = ((await parties.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const items = await call(`/api/v1/contracts/${fx.contractId}/items`, {
      method: 'PUT',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        items: [
          {
            seqNo: 1,
            productId: fx.productId,
            brandSnapshot: 'Brand',
            modelSnapshot: 'M1',
            description: '设备',
            quantity: 1,
            unitPriceCents: 100000,
            warrantyMonths: 12,
            warrantyStartRule: 'installation',
          },
        ],
        rowVersion,
      }),
    });
    rowVersion = ((await items.json()) as { data: { rowVersion: number } }).data.rowVersion;

    await call(`/api/v1/contracts/${fx.contractId}/payment-installments`, {
      method: 'PUT',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        items: [{ seqNo: 1, name: '全款', dueDate: '2026-09-30', amountCents: 100000 }],
        rowVersion,
      }),
    });

    const installments = await call(`/api/v1/contracts/${fx.contractId}/payment-installments`, {
      headers: { Cookie: fx.cookie },
    });
    const installmentId = (
      (await installments.json()) as { data: { items: Array<{ id: number }> } }
    ).data.items[0]?.id;
    expect(installmentId).toBeTruthy();

    const receipt = await call(`/api/v1/payment-installments/${installmentId}/receipts`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        receivedDate: '2026-08-20',
        amountCents: 50000,
        method: 'bank_transfer',
        idempotencyKey: crypto.randomUUID(),
      }),
    });
    expect(receipt.status).toBe(201);
    const receiptId = ((await receipt.json()) as { data: { id: number } }).data.id;

    const voided = await call(`/api/v1/payment-receipts/${receiptId}/void`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ reason: '录入错误' }),
    });
    expect(voided.status).toBe(200);

    const data = await timeline(fx.cookie, 'contract', fx.contractId, '&limit=50');
    const voidedEvent = data.items.find(
      (event) => event.eventType === 'contract_receipt' && event.sourceEntity.id === receiptId,
    );
    expect(voidedEvent?.isVoided).toBe(true);
  });
});
