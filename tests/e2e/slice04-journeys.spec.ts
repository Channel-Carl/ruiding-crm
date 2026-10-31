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
let sharedWorld: { orgId: number; contractId: number; itemId: number; contractNo: string } | null =
  null;

async function ensureApiSession(page: Page): Promise<void> {
  if (sessionToken) return;
  const response = await page.request.post(`${BASE}/api/v1/auth/login`, {
    headers: { Origin: BASE, 'Content-Type': 'application/json' },
    data: { username: ADMIN.username, password: ADMIN.password },
  });
  expect(response.status()).toBe(200);
  const setCookie = response
    .headersArray()
    .find((header) => header.name.toLowerCase() === 'set-cookie');
  const match = /__Host-rd_session=([^;]+)/.exec(setCookie?.value ?? '');
  expect(match, 'login must set the session cookie').not.toBeNull();
  sessionToken = match![1];
}

async function api<T>(
  page: Page,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; data: T }> {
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

async function seedSignedContract(
  page: Page,
  reuse = true,
): Promise<{
  orgId: number;
  contractId: number;
  itemId: number;
  contractNo: string;
}> {
  if (reuse && sharedWorld) return sharedWorld;
  const instanceSuffix = reuse ? '' : `-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const org = await api<{ data: { id: number } }>(page, '/api/v1/organization-units', {
    method: 'POST',
    data: { type: 'university', name: `${ORG}${instanceSuffix}` },
  });
  expect(org.status).toBe(201);
  const orgId = org.data.data.id;

  const contract = await api<{ data: { id: number; contractNo: string } }>(
    page,
    '/api/v1/contracts',
    {
      method: 'POST',
      data: {
        title: `${CONTRACT_TITLE}${instanceSuffix}`,
        amountCents: 200000,
        opportunityIds: [],
      },
    },
  );
  expect(contract.status).toBe(201);
  const contractId = contract.data.data.id;

  // 合同明细只能挂产品库产品，且产品必须已配置库存管理方式。
  // 品牌型号需与其它 spec 造的产品区分开，避免唯一约束冲突。
  const product = await api<{ data: { id: number } }>(page, '/api/v1/products', {
    method: 'POST',
    data: {
      brand: `PB4F${instanceSuffix}`,
      model: `PM4F${instanceSuffix}`,
      name: `设备产品${instanceSuffix}`,
      category: '测试',
      inventoryMode: 'serial',
    },
  });
  expect(product.status).toBe(201);
  const productId = product.data.data.id;

  let detail = (
    await api<{ data: { rowVersion: number } }>(page, `/api/v1/contracts/${contractId}`)
  ).data.data;

  await api(page, `/api/v1/contracts/${contractId}/parties`, {
    method: 'PUT',
    data: {
      parties: [
        { organizationUnitId: orgId, role: 'buyer', nameSnapshot: `买方-${STAMP}` },
        { organizationUnitId: orgId, role: 'end_user', nameSnapshot: `用户-${STAMP}` },
      ],
      rowVersion: detail.rowVersion,
    },
  });

  detail = (await api<{ data: { rowVersion: number } }>(page, `/api/v1/contracts/${contractId}`))
    .data.data;
  const itemsPut = await api<{ data: { items: Array<{ id: number }> } }>(
    page,
    `/api/v1/contracts/${contractId}/items`,
    {
      method: 'PUT',
      data: {
        items: [
          {
            seqNo: 1,
            productId,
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

  detail = (await api<{ data: { rowVersion: number } }>(page, `/api/v1/contracts/${contractId}`))
    .data.data;
  await api(page, `/api/v1/contracts/${contractId}/payment-installments`, {
    method: 'PUT',
    data: {
      items: [{ seqNo: 1, name: '全款', dueDate: '2026-12-31', amountCents: 200000 }],
      rowVersion: detail.rowVersion,
    },
  });

  detail = (await api<{ data: { rowVersion: number } }>(page, `/api/v1/contracts/${contractId}`))
    .data.data;
  const sign = await api(page, `/api/v1/contracts/${contractId}/sign`, {
    method: 'POST',
    data: {
      signDate: '2026-08-20',
      markLinkedOpportunitiesWon: false,
      rowVersion: detail.rowVersion,
    },
  });
  expect(sign.status).toBe(200);

  const result = { orgId, contractId, itemId, contractNo: contract.data.data.contractNo };
  if (reuse) sharedWorld = result;
  return result;
}

test('4F-1: signed contract auto-generates assets and asset timeline shows creation', async ({
  page,
}) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  const world = await seedSignedContract(page);

  const listed = await api<{
    data: { items: Array<{ id: number; contractItemId: number | null }> };
  }>(page, '/api/v1/assets?q=PB&pageSize=20');
  const generatedIds = listed.data.data.items
    .filter((item) => item.contractItemId === world.itemId)
    .map((item) => item.id);
  expect(generatedIds).toHaveLength(2);

  const assetId = generatedIds[0]!;
  const timeline = (
    await api<{ data: { items: Array<{ eventType: string }> } }>(
      page,
      `/api/v1/timeline?entityType=asset&entityId=${assetId}&limit=20`,
    )
  ).data.data;
  expect(timeline.items.some((event) => event.eventType === 'asset_created')).toBe(true);

  await page.goto(`/contracts/${world.contractId}`);
  await expect(page.getByRole('heading', { name: '基本信息' })).toBeVisible();
  await expect(page.locator('#contract-basic').getByText(CONTRACT_TITLE)).toBeVisible();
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

  const created = await api<{ data: { id: number; rowVersion: number } }>(
    page,
    '/api/v1/service-cases',
    {
      method: 'POST',
      data: {
        assetId,
        type: 'repair',
        subject: `报修-${STAMP}`,
        problemDescription: '设备无法开机（虚构）',
      },
    },
  );
  expect(created.status).toBe(201);
  const caseId = created.data.data.id;
  let caseRowVersion = created.data.data.rowVersion;

  await api(page, `/api/v1/service-cases/${caseId}/actions`, {
    method: 'POST',
    data: {
      rowVersion: caseRowVersion,
      actionAt: new Date().toISOString(),
      actionType: 'diagnosis',
      description: '检查电源模块（虚构）',
    },
  });
  const refreshedCase = await api<{ data: { rowVersion: number } }>(
    page,
    `/api/v1/service-cases/${caseId}`,
  );
  caseRowVersion = refreshedCase.data.data.rowVersion;

  const patched = await api<{ data: { rowVersion: number } }>(
    page,
    `/api/v1/service-cases/${caseId}`,
    {
      method: 'PATCH',
      data: { chargeType: 'warranty', rowVersion: caseRowVersion },
    },
  );
  expect(patched.status).toBe(200);

  await login(page, ADMIN.username, ADMIN.password);
  await page.goto(`/service-cases/${caseId}`);
  await expect(page.getByText('当前状态：新建')).toBeVisible();
  await page.getByRole('button', { name: '标记完成' }).click();
  await expect(page.getByText('已标记完成')).toBeVisible();

  const completed = await api<{ data: { status: string } }>(
    page,
    `/api/v1/service-cases/${caseId}`,
  );
  expect(completed.data.data.status).toBe('closed');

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

test.describe('appointment persistence', () => {
  test.use({ timezoneId: 'Asia/Shanghai' });

  test('4F-2A: edited appointment stays synchronized after save and reload', async ({ page }) => {
    await ensureBootstrap(page);
    await login(page, ADMIN.username, ADMIN.password);
    const asset = await api<{ data: { id: number } }>(page, '/api/v1/assets', {
      method: 'POST',
      data: { sourceType: 'competitor', brand: '预约测试', model: '测试设备' },
    });
    expect(asset.status).toBe(201);
    const created = await api<{ data: { id: number } }>(page, '/api/v1/service-cases', {
      method: 'POST',
      data: {
        assetId: asset.data.data.id,
        subject: `预约测试-${STAMP}`,
        scheduledAt: '2026-09-17T01:00:00.000Z',
        isOnline: false,
      },
    });
    expect(created.status).toBe(201);
    const caseId = created.data.data.id;
    await page.goto(`/service-cases/${caseId}`);
    const basic = page.locator('.detail-main > .panel').filter({ hasText: '基础信息' });
    const summary = page.locator('.summary-card').filter({ hasText: '预约时间' });
    const input = basic.getByPlaceholder('选择日期和时间（可空）');
    await expect(summary).toContainText('2026-09-17 09:00');
    await basic.getByRole('button', { name: '编辑', exact: true }).click();
    await expect(input).toHaveValue('2026/09/17 09:00');
    await input.fill('2026/09/18 14:30');
    await input.press('Enter');
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/v1/service-cases/${caseId}`) &&
        response.request().method() === 'PATCH',
    );
    await basic.getByRole('button', { name: '保存', exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(summary).toContainText('2026-09-18 14:30');
    await expect(basic).toContainText('2026-09-18 14:30');
    await expect(page.locator('.next-step')).toContainText('2026-09-18 14:30');
    await page.reload();
    await expect(summary).toContainText('2026-09-18 14:30');
    await expect(basic).toContainText('2026-09-18 14:30');

    // Saving an unchanged input must not subtract another eight hours.
    await basic.getByRole('button', { name: '编辑', exact: true }).click();
    await expect(input).toHaveValue('2026/09/18 14:30');
    await page.locator('.detail-head').getByRole('button', { name: '保存', exact: true }).click();
    await expect(input).toBeHidden();
    const stored = await api<{ data: { scheduledAt: string } }>(
      page,
      `/api/v1/service-cases/${caseId}`,
    );
    expect(stored.data.data.scheduledAt).toBe('2026-09-18T06:30:00.000Z');
    await page.reload();
    await expect(summary).toContainText('2026-09-18 14:30');

    await basic.getByRole('button', { name: '编辑', exact: true }).click();
    await input.fill('');
    await input.press('Tab');
    await basic.getByRole('button', { name: '保存', exact: true }).click();
    await expect(summary).toContainText('未填写');
    await page.reload();
    await expect(summary).toContainText('未填写');
    const cleared = await api<{ data: { scheduledAt: string | null } }>(
      page,
      `/api/v1/service-cases/${caseId}`,
    );
    expect(cleared.data.data.scheduledAt).toBeNull();
  });
});

test('4F-2B: creates a cross-contract multi-device service from the contract card', async ({
  page,
}) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  const first = await seedSignedContract(page);
  const second = await seedSignedContract(page, false);
  const firstAssets = await api<{
    data: { items: Array<{ id: number; contractItemId: number | null }> };
  }>(page, `/api/v1/assets?contractId=${first.contractId}&pageSize=20`);
  const secondAssets = await api<{
    data: { items: Array<{ id: number; contractItemId: number | null }> };
  }>(page, `/api/v1/assets?contractId=${second.contractId}&pageSize=20`);
  const subject = `跨合同现场培训-${STAMP}`;

  await page.goto(`/contracts/${first.contractId}`);
  const serviceCard = page.locator('#contract-service');
  await expect(serviceCard.getByRole('heading', { name: '售后服务' })).toBeVisible();
  await serviceCard.getByRole('button', { name: '发起售后' }).click();

  const dialog = page.locator('.el-dialog:visible').filter({ hasText: '发起售后服务' });
  await expect(dialog).toBeVisible();
  await dialog.locator('.contract-asset-choice').filter({ hasText: 'PB PM' }).first().click();
  const assetSelector = dialog
    .locator('.el-form-item')
    .filter({ hasText: '服务设备' })
    .locator('.el-select');
  await assetSelector.click();
  await assetSelector.locator('input').fill(second.contractNo);
  await expect(
    page
      .locator('.el-select-dropdown:visible .el-select-dropdown__item')
      .filter({ hasText: first.contractNo }),
  ).toHaveCount(0);
  const secondOption = page
    .locator('.el-select-dropdown:visible .el-select-dropdown__item')
    .filter({ hasText: second.contractNo })
    .first();
  await expect(secondOption).toBeVisible();
  await secondOption.click();
  await dialog
    .locator('.el-form-item')
    .filter({ hasText: '服务主题' })
    .getByRole('textbox')
    .fill(subject);
  await dialog
    .locator('.el-form-item')
    .filter({ hasText: '问题或服务说明' })
    .getByRole('textbox')
    .fill('两份合同设备联合现场培训');
  const methodSelect = dialog.locator('.el-form-item').filter({ hasText: '服务方式' });
  await methodSelect.locator('.el-select').click();
  await page.locator('.el-select-dropdown:visible').getByText('现场服务', { exact: true }).click();
  await dialog.getByRole('button', { name: '创建售后' }).click();

  await expect(dialog).toBeHidden();
  await expect(serviceCard.getByText(subject)).toBeVisible();
  const created = await api<{
    data: { items: Array<{ id: number; subject: string; assets: Array<{ assetId: number }> }> };
  }>(page, `/api/v1/service-cases?contractId=${first.contractId}&q=${encodeURIComponent(subject)}`);
  const caseRow = created.data.data.items.find((item) => item.subject === subject);
  expect(caseRow?.assets).toHaveLength(2);
  expect(
    caseRow?.assets.some((asset) =>
      secondAssets.data.data.items.some((secondAsset) => secondAsset.id === asset.assetId),
    ),
  ).toBe(true);
  expect(
    caseRow?.assets.some((asset) =>
      firstAssets.data.data.items.some((firstAsset) => firstAsset.id === asset.assetId),
    ),
  ).toBe(true);

  await serviceCard.getByRole('button', { name: '查看全部' }).click();
  await expect(page).toHaveURL(new RegExp(`contractId=${first.contractId}`));
  await expect(page.getByText(subject)).toBeVisible();
  await page.getByText(subject).click();
  await expect(page.getByText('2 台设备 · 2 份合同')).toBeVisible();
  await expect(page.getByText(first.contractNo)).toBeVisible();
  await expect(page.getByText(second.contractNo)).toBeVisible();
});

test('4F-3: cron creates task_due notification and read API marks it read', async ({ page }) => {
  await ensureApiSession(page);
  const world = await seedSignedContract(page);

  const dueAt = new Date();
  dueAt.setUTCHours(12, 0, 0, 0);
  const task = await api<{ data: { id: number }; error?: { message: string } }>(
    page,
    '/api/v1/tasks',
    {
      method: 'POST',
      data: {
        title: `4F待办-${STAMP}`,
        dueAt: dueAt.toISOString(),
        status: 'pending',
        organizationUnitId: world.orgId,
      },
    },
  );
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

test('4F-4: users without asset/service permission are denied server-side', async ({
  page,
  request,
}) => {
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
  const setCookie = loginResp
    .headersArray()
    .find((header) => header.name.toLowerCase() === 'set-cookie');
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

test('4F-2C: creates a service case without a system contract from a product model', async ({
  page,
}) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  const releasePopup = page.getByRole('dialog', { name: '系统更新', exact: true });
  await releasePopup.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
  if (await releasePopup.isVisible().catch(() => false)) {
    await releasePopup.getByRole('button', { name: '我知道了' }).click();
    await expect(releasePopup).toBeHidden();
  }
  const stamp = Date.now();
  const org = await api<{ data: { id: number } }>(page, '/api/v1/organization-units', {
    method: 'POST',
    data: { type: 'university', name: `NC客户${stamp}` },
  });
  expect(org.status).toBe(201);
  const product = await api<{ data: { id: number } }>(page, '/api/v1/products', {
    method: 'POST',
    data: {
      brand: `NCBrand${stamp}`,
      model: `NCModel${stamp}`,
      name: `无合同设备${stamp}`,
      category: '测试',
      inventoryMode: 'serial',
    },
  });
  expect(product.status).toBe(201);

  await page.goto('/service-cases?create=1');
  const dialog = page.locator('.el-dialog:visible').filter({ hasText: '发起售后服务' });
  await expect(dialog).toBeVisible();
  await dialog.getByText('没有合同，新建设备').click();

  const productItem = dialog.locator('.el-form-item').filter({ hasText: '产品型号' });
  await productItem.locator('input').click();
  await productItem.locator('input').fill(`NCModel${stamp}`);
  const productOption = page.getByRole('option', { name: new RegExp(`NCModel${stamp}`) }).first();
  await expect(productOption).toBeVisible();
  await productOption.click();

  // Typing without selecting must not silently discard the customer.
  await dialog.getByPlaceholder('搜索客户名称').fill(`NC客户${stamp}`);
  await dialog.getByRole('button', { name: '创建售后' }).click();
  await expect(
    dialog.getByText('请从下拉列表选择客户，或点击“新建客户”；暂不填写请清空客户名称'),
  ).toBeVisible();
  await dialog.getByPlaceholder('搜索客户名称').click();
  await page.getByRole('option', { name: `NC客户${stamp}`, exact: true }).click({ timeout: 10000 });
  const serial = `SN-NC-${stamp}`;
  await dialog.getByPlaceholder('没有可不填').fill(serial);
  await dialog.getByPlaceholder('例如 2025 年原合同号').fill('2025-HT-E2E');
  const subject = `无合同售后-${stamp}`;
  await dialog
    .locator('.el-form-item')
    .filter({ hasText: '服务主题' })
    .locator('input')
    .fill(subject);
  await dialog.getByRole('button', { name: '创建售后' }).click();

  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/service-cases\/\d+$/);
  await expect(page.getByText('历史合同号/备注')).toBeVisible();
  await expect(page.getByText('2025-HT-E2E')).toBeVisible();
  await expect(page.getByText(serial)).toBeVisible();
  await expect(page.getByText(`客户：NC客户${stamp}`, { exact: true })).toBeVisible();
  const correctedName = `补录客户${stamp}`;
  const corrected = await api<{ data: { id: number } }>(page, '/api/v1/organization-units', {
    method: 'POST',
    data: { type: 'university', name: correctedName },
  });
  expect(corrected.status).toBe(201);
  await page.getByRole('button', { name: '补录/修改客户', exact: true }).click();
  const customerDialog = page.getByRole('dialog', { name: '补录/修改客户', exact: true });
  await customerDialog.getByPlaceholder('搜索客户名称').fill(correctedName);
  await page.getByRole('option', { name: correctedName, exact: true }).click();
  await customerDialog.getByRole('button', { name: '保存客户', exact: true }).click();
  await expect(customerDialog).toBeHidden();
  await expect(page.getByText(`客户：${correctedName}`, { exact: true })).toBeVisible();
  await page.goto(`/service-cases?q=${encodeURIComponent(correctedName)}`);
  await expect(
    page.getByRole('row').filter({ hasText: subject }).getByText(correctedName, { exact: true }),
  ).toBeVisible();

  const rows = await api<{ data: { items: Array<{ subject: string; legacyContractNo: string }> } }>(
    page,
    `/api/v1/service-cases?q=${encodeURIComponent(subject)}`,
  );
  const created = rows.data.data.items.find((item) => item.subject === subject);
  expect(created?.legacyContractNo).toBe('2025-HT-E2E');
});
