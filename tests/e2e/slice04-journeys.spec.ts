import { expect, test, type Page } from '@playwright/test';
import { ADMIN, ensureBootstrap, login } from './helpers';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(120_000);

const STAMP = Date.now();
const BASE = 'http://127.0.0.1:8788';
const ORG = `4F大学-${STAMP}`;
const CONTRACT_TITLE = `4F合同-${STAMP}`;

let sessionToken = '';
let sharedWorld: { orgId: number; contractId: number; itemId: number } | null = null;

async function ensureApiSession(page: Page): Promise<void> {
  if (sessionToken) return;
  const response = await page.request.post(`${BASE}/api/v1/auth/login`, {
    headers: { Origin: BASE, 'Content-Type': 'application/json' },
    data: { username: ADMIN.username, password: ADMIN.password },
  });
  expect(response.status()).toBe(200);
  const setCookie = response.headersArray().find((header) => header.name.toLowerCase() === 'set-cookie');
  const match = /__Host-rd_session=([^;]+)/.exec(setCookie?.value ?? '');
  expect(match, 'login must set the session cookie').not.toBeNull();
  sessionToken = match![1];
}

async function api<T>(page: Page, path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  await ensureApiSession(page);
  const response = await page.request.fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Origin: BASE,
      Cookie: `__Host-rd_session=${sessionToken}`,
      ...(init.headers ?? {}),
    },
  });
  return { status: response.status(), data: (await response.json()) as T };
}

async function seedSignedContract(page: Page, reuse = true): Promise<{
  orgId: number;
  contractId: number;
  itemId: number;
}> {
  if (reuse && sharedWorld) return sharedWorld;
  const org = await api<{ data: { id: number } }>(page, '/api/v1/organization-units', {
    method: 'POST',
    data: { type: 'university', name: ORG },
  });
  expect(org.status).toBe(201);
  const orgId = org.data.data.id;

  const contract = await api<{ data: { id: number } }>(page, '/api/v1/contracts', {
    method: 'POST',
    data: { title: CONTRACT_TITLE, amountCents: 200000, opportunityIds: [] },
  });
  expect(contract.status).toBe(201);
  const contractId = contract.data.data.id;

  let detail = (
    await api<{ data: { rowVersion: number } }>(page, `/api/v1/contracts/${contractId}`)
  ).data.data;

  await api(page, `/api/v1/contracts/${contractId}/parties`, {
    method: 'PUT',
    data: {
      parties: [
        { organizationUnitId: orgId, role: 'seller', nameSnapshot: `卖方-${STAMP}` },
        { organizationUnitId: orgId, role: 'buyer', nameSnapshot: `买方-${STAMP}` },
        { organizationUnitId: orgId, role: 'end_user', nameSnapshot: `用户-${STAMP}` },
      ],
      rowVersion: detail.rowVersion,
    },
  });

  detail = (await api<{ data: { rowVersion: number } }>(page, `/api/v1/contracts/${contractId}`)).data.data;
  const itemsPut = await api<{ data: { items: Array<{ id: number }> } }>(
    page,
    `/api/v1/contracts/${contractId}/items`,
    {
      method: 'PUT',
      data: {
        items: [
          {
            seqNo: 1,
            brandSnapshot: 'PB',
            modelSnapshot: 'PM',
            description: '主机（虚构）',
            quantity: 2,
            unitPriceCents: 100000,
          },
        ],
        rowVersion: detail.rowVersion,
      },
    },
  );
  expect(itemsPut.status).toBe(200);
  const itemId = itemsPut.data.data.items[0]!.id;

  detail = (await api<{ data: { rowVersion: number } }>(page, `/api/v1/contracts/${contractId}`)).data.data;
  await api(page, `/api/v1/contracts/${contractId}/payment-installments`, {
    method: 'PUT',
    data: {
      items: [{ seqNo: 1, name: '全款', dueDate: '2026-12-31', amountCents: 200000 }],
      rowVersion: detail.rowVersion,
    },
  });

  detail = (await api<{ data: { rowVersion: number } }>(page, `/api/v1/contracts/${contractId}`)).data.data;
  const sign = await api(page, `/api/v1/contracts/${contractId}/sign`, {
    method: 'POST',
    data: { signDate: '2026-08-20', markLinkedOpportunitiesWon: false, rowVersion: detail.rowVersion },
  });
  expect(sign.status).toBe(200);

  sharedWorld = { orgId, contractId, itemId };
  return sharedWorld;
}

test('4F-1: signed contract generates assets and asset timeline shows creation', async ({ page }) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  const world = await seedSignedContract(page);

  const generated = await api<{ data: { createdIds: number[] } }>(
    page,
    `/api/v1/contract-items/${world.itemId}/generate-assets`,
    {
      method: 'POST',
      data: { quantity: 1, mode: 'per_unit', confirmEndUserOrganizationId: world.orgId },
    },
  );
  expect(generated.status).toBe(201);
  expect(generated.data.data.createdIds).toHaveLength(1);

  const assetId = generated.data.data.createdIds[0]!;
  const timeline = (
    await api<{ data: { items: Array<{ eventType: string }> } }>(
      page,
      `/api/v1/timeline?entityType=asset&entityId=${assetId}&limit=20`,
    )
  ).data.data;
  expect(timeline.items.some((event) => event.eventType === 'asset_created')).toBe(true);

  await page.goto(`/contracts/${world.contractId}`);
  await expect(page.getByRole('heading', { name: '概览' })).toBeVisible();
  await expect(page.getByTestId('generate-assets').first()).toBeVisible();
});

test('4F-2: service case lifecycle resolve/close and timeline events', async ({ page }) => {
  await ensureApiSession(page);
  const world = await seedSignedContract(page);

  const asset = await api<{ data: { id: number } }>(page, '/api/v1/assets', {
    method: 'POST',
    data: {
      sourceType: 'competitor',
      brand: '竞品X',
      model: 'M1',
      ownerOrganizationUnitId: world.orgId,
      installedOrganizationUnitId: world.orgId,
    },
  });
  expect(asset.status).toBe(201);
  const assetId = asset.data.data.id;

  const created = await api<{ data: { id: number; rowVersion: number } }>(page, '/api/v1/service-cases', {
    method: 'POST',
    data: {
      assetId,
      type: 'repair',
      subject: `报修-${STAMP}`,
      problemDescription: '设备无法开机（虚构）',
    },
  });
  expect(created.status).toBe(201);
  const caseId = created.data.data.id;

  let rowVersion = created.data.data.rowVersion;
  const diagnosing = await api(page, `/api/v1/service-cases/${caseId}/change-status`, {
    method: 'POST',
    data: { toStatus: 'diagnosing', rowVersion },
  });
  expect(diagnosing.status).toBe(200);
  rowVersion += 1;

  const inProgress = await api(page, `/api/v1/service-cases/${caseId}/change-status`, {
    method: 'POST',
    data: { toStatus: 'in_progress', rowVersion },
  });
  expect(inProgress.status).toBe(200);
  rowVersion += 1;

  await api(page, `/api/v1/service-cases/${caseId}/actions`, {
    method: 'POST',
    data: {
      actionAt: new Date().toISOString(),
      actionType: 'diagnosis',
      description: '检查电源模块（虚构）',
    },
  });

  const patched = await api<{ data: { rowVersion: number } }>(page, `/api/v1/service-cases/${caseId}`, {
    method: 'PATCH',
    data: { chargeType: 'warranty', rowVersion },
  });
  expect(patched.status).toBe(200);
  rowVersion = patched.data.data.rowVersion;

  const resolved = await api(page, `/api/v1/service-cases/${caseId}/resolve`, {
    method: 'POST',
    data: { resolution: '更换电源模块后恢复正常（虚构）', rowVersion },
  });
  expect(resolved.status).toBe(200);
  rowVersion += 1;

  const closed = await api(page, `/api/v1/service-cases/${caseId}/close`, {
    method: 'POST',
    data: { confirmedComplete: true, rowVersion },
  });
  expect(closed.status).toBe(200);

  const timeline = (
    await api<{ data: { items: Array<{ eventType: string }> } }>(
      page,
      `/api/v1/timeline?entityType=service_case&entityId=${caseId}&limit=30`,
    )
  ).data.data;
  expect(timeline.items.some((event) => event.eventType === 'service_case_created')).toBe(true);
  expect(timeline.items.some((event) => event.eventType === 'service_action')).toBe(true);
  expect(timeline.items.some((event) => event.eventType === 'service_case_resolved')).toBe(true);
  expect(timeline.items.some((event) => event.eventType === 'service_case_closed')).toBe(true);
});

test('4F-3: cron creates task_due notification and read API marks it read', async ({ page }) => {
  await ensureApiSession(page);
  const world = await seedSignedContract(page);

  const dueAt = new Date();
  dueAt.setUTCHours(12, 0, 0, 0);
  const task = await api<{ data: { id: number }; error?: { message: string } }>(page, '/api/v1/tasks', {
    method: 'POST',
    data: {
      title: `4F待办-${STAMP}`,
      dueAt: dueAt.toISOString(),
      status: 'pending',
      organizationUnitId: world.orgId,
    },
  });
  expect(task.status, task.data.error?.message).toBe(201);

  const before = (
    await api<{ data: { count: number } }>(page, '/api/v1/notifications/unread-count')
  ).data.data.count;

  const cron = await api(page, '/api/v1/system/trigger-cron', { method: 'POST', data: {} });
  expect(cron.status).toBe(200);

  const afterCron = (
    await api<{ data: { count: number } }>(page, '/api/v1/notifications/unread-count')
  ).data.data.count;
  expect(afterCron).toBeGreaterThanOrEqual(before);

  const list = (
    await api<{ data: { items: Array<{ id: number; readAt: string | null; type: string }> } }>(
      page,
      '/api/v1/notifications?unreadOnly=true',
    )
  ).data.data;
  const target = list.items.find((item) => item.type === 'task_due');
  expect(target).toBeDefined();
  if (!target) return;

  const read = await api<{ data: { readAt: string | null } }>(
    page,
    `/api/v1/notifications/${target.id}/read`,
    { method: 'POST', data: {} },
  );
  expect(read.status).toBe(200);
  expect(read.data.data.readAt).not.toBeNull();
});

test('4F-4: users without asset/service permission are denied server-side', async ({ page, request }) => {
  await ensureApiSession(page);
  const username = `e2e.nosvc.${STAMP}`;
  await api(page, '/api/v1/system/accounts', {
    method: 'POST',
    data: { username, displayName: '无设备售后', temporaryPassword: 'TempPassword12' },
  });
  const accounts = (
    await api<{ data: Array<{ id: number; rowVersion: number; username: string }> }>(
      page,
      '/api/v1/system/accounts',
    )
  ).data.data;
  const created = accounts.find((account) => account.username === username);
  expect(created).toBeDefined();
  if (!created) return;

  await api(page, `/api/v1/system/accounts/${created.id}/permissions`, {
    method: 'PUT',
    data: {
      rowVersion: created.rowVersion,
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
        canView: module === 'work',
        canEdit: false,
        canArchive: false,
      })),
    },
  });

  const loginResp = await request.post(`${BASE}/api/v1/auth/login`, {
    headers: { Origin: BASE, 'Content-Type': 'application/json' },
    data: { username, password: 'TempPassword12' },
  });
  expect(loginResp.status()).toBe(200);
  const setCookie = loginResp.headersArray().find((header) => header.name.toLowerCase() === 'set-cookie');
  const match = /__Host-rd_session=([^;]+)/.exec(setCookie?.value ?? '');
  expect(match).not.toBeNull();
  const limitedCookie = `__Host-rd_session=${match![1]}`;

  const assetList = await request.get(`${BASE}/api/v1/assets`, {
    headers: { Origin: BASE, Cookie: limitedCookie },
  });
  expect(assetList.status()).toBe(403);

  const serviceCreate = await request.post(`${BASE}/api/v1/service-cases`, {
    headers: { Origin: BASE, Cookie: limitedCookie, 'Content-Type': 'application/json' },
    data: {
      assetId: 1,
      type: 'repair',
      subject: '越权',
      problemDescription: '应被拒绝',
    },
  });
  expect(serviceCreate.status()).toBe(403);
});
