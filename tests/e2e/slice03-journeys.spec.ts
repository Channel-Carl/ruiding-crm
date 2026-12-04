import { expect, test, type Page } from '@playwright/test';
import { ADMIN, ensureBootstrap, login } from './helpers';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(120_000);

const STAMP = Date.now();
const BASE = 'http://127.0.0.1:8788';
const ORG = `3D大学-${STAMP}`;
const OPP_A = `3D商机A-${STAMP}`;
const OPP_B = `3D商机B-${STAMP}`;
const CONTRACT_TITLE = `3D合同-${STAMP}`;

let sessionToken = '';
let worldSequence = 0;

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

async function loginAdmin(page: Page) {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
}

async function seedWorld(page: Page): Promise<{
  orgId: number;
  oppAId: number;
  oppBId: number;
  contractId: number;
  instrumentProductId: number;
  instrumentBrand: string;
  instrumentModel: string;
  accessoryProductId: number;
}> {
  const suffix = worldSequence === 0 ? '' : `-${worldSequence}`;
  worldSequence += 1;
  const postOrg = await api<{ data?: { id: number }; error?: { message: string } }>(
    page,
    '/api/v1/organization-units',
    { method: 'POST', data: { type: 'university', name: `${ORG}${suffix}` } },
  );
  expect(postOrg.status, postOrg.data.error?.message ?? 'create org').toBe(201);
  const orgId = (postOrg.data as { data: { id: number } }).data.id;

  async function createOpp(title: string): Promise<number> {
    const created = await api<{ data: { id: number }; error?: { message: string } }>(
      page,
      '/api/v1/opportunities',
      { method: 'POST', data: { organizationUnitId: orgId, title, source: 'outbound' } },
    );
    expect(created.status, created.data.error?.message ?? 'create opp').toBe(201);
    return created.data.data.id;
  }
  const oppAId = await createOpp(`${OPP_A}${suffix}`);
  const oppBId = await createOpp(`${OPP_B}${suffix}`);

  const contract = await api<{ data: { id: number }; error?: { message: string } }>(
    page,
    '/api/v1/contracts',
    {
      method: 'POST',
      data: {
        title: `${CONTRACT_TITLE}${suffix}`,
        amountCents: 300000,
        opportunityIds: [oppAId, oppBId],
      },
    },
  );
  expect(contract.status, contract.data.error?.message ?? 'create contract').toBe(201);
  const contractId = contract.data.data.id;

  // 合同明细只能挂产品库产品，且产品必须已配置库存管理方式。
  // 品牌型号带本轮 STAMP，避免多次运行命中唯一约束。
  const instrumentBrand = `PB${STAMP}${suffix}`;
  const instrumentModel = `PM${STAMP}${suffix}`;
  const instrument = await api<{ data: { id: number }; error?: { message: string } }>(
    page,
    '/api/v1/products',
    {
      method: 'POST',
      data: {
        brand: instrumentBrand,
        model: instrumentModel,
        name: `主机产品${suffix}`,
        category: '测试',
        inventoryMode: 'serial',
      },
    },
  );
  expect(instrument.status, instrument.data.error?.message ?? 'create instrument').toBe(201);
  const accessory = await api<{ data: { id: number }; error?: { message: string } }>(
    page,
    '/api/v1/products',
    {
      method: 'POST',
      data: {
        brand: `AB${STAMP}${suffix}`,
        model: `AM${STAMP}${suffix}`,
        name: `配件产品${suffix}`,
        category: '测试',
        inventoryMode: 'batch',
      },
    },
  );
  expect(accessory.status, accessory.data.error?.message ?? 'create accessory').toBe(201);

  return {
    orgId,
    oppAId,
    oppBId,
    contractId,
    instrumentProductId: (instrument.data as { data: { id: number } }).data.id,
    instrumentBrand,
    instrumentModel,
    accessoryProductId: (accessory.data as { data: { id: number } }).data.id,
  };
}

test('3D-1/2/5: draft preserves explicit amounts, reports mismatches, then signs after correction', async ({
  page,
}) => {
  await loginAdmin(page);
  const world = await seedWorld(page);

  // Parties via API using the real rowVersion from a fresh GET.
  const fetchDetail = async () =>
    (
      (await (
        await api<{ data: { rowVersion: number } }>(page, `/api/v1/contracts/${world.contractId}`)
      ).data) as { data: { rowVersion: number } }
    ).data;
  let detail = await fetchDetail();

  const partiesPut = await api<{ data?: { rowVersion: number }; error?: { message: string } }>(
    page,
    `/api/v1/contracts/${world.contractId}/parties`,
    {
      method: 'PUT',
      data: {
        parties: [
          { organizationUnitId: 1, role: 'buyer', nameSnapshot: `买方-${STAMP}` },
          { organizationUnitId: 1, role: 'end_user', nameSnapshot: `用户组-${STAMP}` },
        ],
        rowVersion: detail.rowVersion,
      },
    },
  );
  expect(partiesPut.status, JSON.stringify(partiesPut.data)).toBe(200);

  // Replacing product lines preserves the explicit contract amount, so the
  // temporary mismatch remains visible until the line items are corrected.
  detail = await fetchDetail();
  await api(page, `/api/v1/contracts/${world.contractId}/items`, {
    method: 'PUT',
    data: {
      items: [
        {
          seqNo: 1,
          productId: world.instrumentProductId,
          brandSnapshot: 'PB',
          modelSnapshot: 'PM',
          description: '主机（虚构）',
          quantity: 1,
          unitPriceCents: 100000,
        },
      ],
      rowVersion: detail.rowVersion,
    },
  });

  await page.goto(`/contracts/${world.contractId}`);
  await expect(page.getByRole('heading', { name: '基本信息' })).toBeVisible();
  await expect(page.getByText('明细总额与合同金额不一致')).toBeVisible();

  // Fix items to match, then sign through the UI dialog.
  detail = await fetchDetail();
  const itemsFix = await api<{ data?: unknown; error?: { message: string } }>(
    page,
    `/api/v1/contracts/${world.contractId}/items`,
    {
      method: 'PUT',
      data: {
        items: [
          {
            seqNo: 1,
            productId: world.instrumentProductId,
            brandSnapshot: 'PB',
            modelSnapshot: 'PM',
            description: '主机（虚构）',
            quantity: 1,
            unitPriceCents: 100000,
          },
          {
            seqNo: 2,
            productId: world.accessoryProductId,
            brandSnapshot: 'ACC',
            modelSnapshot: 'AC',
            description: '配件包（虚构）',
            quantity: 4,
            unitPriceCents: 50000,
          },
        ],
        rowVersion: detail.rowVersion,
      },
    },
  );
  expect(itemsFix.status, JSON.stringify(itemsFix.data)).toBe(200);

  // Create a payment plan matching the contract amount (required for signing).
  detail = await fetchDetail();
  const planPut = await api<{ data?: unknown; error?: { message: string } }>(
    page,
    `/api/v1/contracts/${world.contractId}/payment-installments`,
    {
      method: 'PUT',
      data: {
        items: [
          { seqNo: 1, name: '首期', dueDate: '2026-09-30', amountCents: 200000 },
          { seqNo: 2, name: '尾款', dueDate: '2026-12-31', amountCents: 100000 },
        ],
        rowVersion: detail.rowVersion,
      },
    },
  );
  expect(planPut.status, JSON.stringify(planPut.data)).toBe(200);

  // Reload so the browser-side copy reflects the fixed items/plan before signing.
  await page.goto(`/contracts/${world.contractId}`);
  await expect(page.getByRole('heading', { name: '基本信息' })).toBeVisible();
  await expect(page.getByText('明细总额与合同金额不一致')).toHaveCount(0);

  await page.getByRole('button', { name: '签署' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: '确认签署' }).click();
  await expect(page.getByRole('button', { name: '开始执行' })).toBeVisible({ timeout: 15_000 });

  // Both linked opportunities are won with won_date = sign date.
  for (const oppId of [world.oppAId, world.oppBId]) {
    const opp = (
      await (
        await api<{ data: { status: string; wonDate: string | null } }>(
          page,
          `/api/v1/opportunities/${oppId}`,
        )
      ).data
    ).data;
    expect(opp.status).toBe('won');
    expect(opp.wonDate).not.toBeNull();
  }
});

test('3D-6: signing saves locally added product lines before the status transition', async ({
  page,
}) => {
  await loginAdmin(page);
  const world = await seedWorld(page);
  const fetchDetail = async () =>
    (
      (await (
        await api<{ data: { rowVersion: number } }>(page, `/api/v1/contracts/${world.contractId}`)
      ).data) as { data: { rowVersion: number } }
    ).data;
  const detail = await fetchDetail();
  const partiesPut = await api<{ error?: { message: string } }>(
    page,
    `/api/v1/contracts/${world.contractId}/parties`,
    {
      method: 'PUT',
      data: {
        parties: [
          { organizationUnitId: 1, role: 'buyer', nameSnapshot: `买方-${STAMP}` },
          { organizationUnitId: 1, role: 'end_user', nameSnapshot: `用户组-${STAMP}` },
        ],
        rowVersion: detail.rowVersion,
      },
    },
  );
  expect(partiesPut.status, partiesPut.data.error?.message ?? 'save parties').toBe(200);

  await page.goto(`/contracts/${world.contractId}`);
  await expect(page.getByRole('heading', { name: '产品明细' })).toBeVisible();
  // 明细行只能从产品库选：打开选择弹窗并挑中本轮的仪器产品。
  await page.getByRole('button', { name: '从产品库添加产品' }).click();
  const picker = page.getByRole('dialog', { name: '从产品库选择', exact: true });
  await picker.getByRole('combobox').fill(world.instrumentBrand);
  await page
    .getByRole('option')
    .filter({ hasText: world.instrumentBrand })
    .filter({ hasText: world.instrumentModel })
    .click();
  await expect(picker).toBeHidden();
  const productRow = page
    .locator('#contract-products')
    .getByRole('row')
    .filter({ hasText: world.instrumentModel });
  await productRow.getByRole('spinbutton').fill('2');
  await productRow.getByRole('textbox').fill('1500');

  await page.getByRole('button', { name: '签署' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: '确认签署' }).click();
  await expect(page.getByRole('button', { name: '开始执行' })).toBeVisible({ timeout: 15_000 });

  const signed = await api<{
    data: {
      amountCents: number;
      items: Array<{ brandSnapshot: string; modelSnapshot: string; quantity: number }>;
    };
  }>(page, `/api/v1/contracts/${world.contractId}`);
  expect(signed.status).toBe(200);
  expect(signed.data.data.amountCents).toBe(300000);
  expect(signed.data.data.items).toHaveLength(1);
  expect(signed.data.data.items[0]).toMatchObject({
    brandSnapshot: world.instrumentBrand,
    modelSnapshot: world.instrumentModel,
    quantity: 2,
  });
});

test('3D-7: draft edit chains write responses instead of stale cross-request reads', async ({
  page,
}) => {
  await loginAdmin(page);
  const world = await seedWorld(page);
  const detailPath = `/api/v1/contracts/${world.contractId}`;
  const initial = await api<{ data: { rowVersion: number } }>(page, detailPath);
  const endUser = {
    organizationUnitId: world.orgId,
    role: 'end_user',
    nameSnapshot: '测试联系人',
    addressSnapshot: '测试实验室',
    contactSnapshot: 'contract-test@example.com',
  };
  const parties = await api(page, `${detailPath}/parties`, {
    method: 'PUT',
    data: { parties: [endUser], rowVersion: initial.data.data.rowVersion },
  });
  expect(parties.status).toBe(200);
  const staleEnvelope = (await api<unknown>(page, detailPath)).data;

  await page.addLocatorHandler(
    page.getByRole('dialog', { name: '系统更新', exact: true }),
    (dialog) => dialog.getByRole('button', { name: '我知道了' }).click(),
  );
  await page.goto(detailPath.replace('/api/v1', ''));
  await expect(page.getByRole('heading', { name: '基本信息' })).toBeVisible();

  let writeCount = 0;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith(detailPath) && ['PATCH', 'PUT'].includes(request.method())) {
      writeCount += 1;
    }
  });
  await page.route(`**${detailPath}`, async (route) => {
    if (route.request().method() === 'GET' && writeCount > 0 && writeCount < 4) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(staleEnvelope),
      });
      return;
    }
    await route.continue();
  });

  const basic = page.locator('#contract-basic');
  await basic
    .locator('.el-form-item')
    .filter({ hasText: '合同主题' })
    .locator('input')
    .fill(`连续保存-${STAMP}`);
  await basic
    .locator('.el-form-item')
    .filter({ hasText: '合同金额' })
    .locator('input')
    .fill('4321');
  await basic
    .locator('.el-form-item')
    .filter({ hasText: '实际合同额' })
    .locator('input')
    .fill('4000');

  await basic.getByRole('button', { name: '保存基本信息与产品' }).click();
  await expect(page.getByText('已保存', { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState('networkidle');
  expect(writeCount).toBe(4);

  const saved = await api<{
    data: {
      title: string;
      amountCents: number;
      actualAmountCents: number;
      parties: Array<typeof endUser>;
    };
  }>(page, detailPath);
  expect(saved.status).toBe(200);
  expect(saved.data.data).toMatchObject({
    title: `连续保存-${STAMP}`,
    amountCents: 432100,
    actualAmountCents: 400000,
  });
  expect(saved.data.data.parties).toMatchObject([endUser]);
});

test('3D-3/4: partial receipts, overdue second term, void and reversal keep facts straight', async ({
  page,
}) => {
  await loginAdmin(page);
  const contracts = (
    await (
      await api<{ data: { items: Array<{ id: number; contractNo: string; title: string }> } }>(
        page,
        `/api/v1/contracts?q=${encodeURIComponent(CONTRACT_TITLE)}`,
      )
    ).data
  ).data;
  const target = contracts.items.find((item) => item.title === CONTRACT_TITLE);
  expect(target).toBeDefined();
  if (!target) return;

  const installments = (
    await (
      await api<{ data: { items: Array<{ id: number; seqNo: number }> } }>(
        page,
        `/api/v1/contracts/${target.id}/payment-installments`,
      )
    ).data
  ).data.items;
  const first = installments.find((item) => item.seqNo === 1);
  const second = installments.find((item) => item.seqNo === 2);
  expect(first).toBeDefined();
  expect(second).toBeDefined();
  if (!first || !second) return;

  // First installment: two partial receipts (100k + 50k ≤ 200k).
  const r1 = await api<{ data: { id: number } }>(
    page,
    `/api/v1/payment-installments/${first.id}/receipts`,
    {
      method: 'POST',
      data: {
        receivedDate: new Date().toISOString().slice(0, 10),
        amountCents: 100000,
        method: 'bank_transfer',
        idempotencyKey: crypto.randomUUID(),
      },
    },
  );
  expect(r1.status).toBe(201);
  await api(page, `/api/v1/payment-installments/${first.id}/receipts`, {
    method: 'POST',
    data: {
      receivedDate: new Date().toISOString().slice(0, 10),
      amountCents: 50000,
      method: 'cash',
      idempotencyKey: crypto.randomUUID(),
    },
  });

  // Over-receipt rejected.
  const over = await api<{ error?: { code: string } }>(
    page,
    `/api/v1/payment-installments/${first.id}/receipts`,
    {
      method: 'POST',
      data: {
        receivedDate: new Date().toISOString().slice(0, 10),
        amountCents: 60000,
        method: 'cash',
        idempotencyKey: crypto.randomUUID(),
      },
    },
  );
  expect(over.status).toBe(422);

  // First is partial now; second has zero receipts and a future due → not overdue yet.
  const installmentsAfterPartial = await api<{
    data: { items: Array<{ id: number; status: string }> };
  }>(page, `/api/v1/contracts/${target.id}/payment-installments`);
  expect(installmentsAfterPartial.status).toBe(200);
  const afterPartial = installmentsAfterPartial.data.data.items;
  expect(afterPartial.find((item) => item.id === first.id)?.status).toBe('partial');

  // Void the 50k receipt → effective back to 100k.
  const receiptsList1 = await api<{
    data: {
      items: Array<{ id: number; amountCents: number; voidedAt: string | null }>;
      effectiveReceivedCents: number;
    };
  }>(page, `/api/v1/payment-installments/${first.id}/receipts`);
  expect(receiptsList1.status).toBe(200);
  const receipts50k = receiptsList1.data.data.items.filter(
    (receipt) => receipt.amountCents === 50000 && receipt.voidedAt === null,
  );
  expect(receipts50k.length).toBe(1);
  await api(page, `/api/v1/payment-receipts/${receipts50k[0].id}/void`, {
    method: 'POST',
    data: { reason: `误录作废-${STAMP}` },
  });
  const afterVoid = await api<{ data: { effectiveReceivedCents: number } }>(
    page,
    `/api/v1/payment-installments/${first.id}/receipts`,
  );
  expect(afterVoid.status).toBe(200);
  expect(afterVoid.data.data.effectiveReceivedCents).toBe(100000);

  // Re-register 100k to settle first fully.
  await api(page, `/api/v1/payment-installments/${first.id}/receipts`, {
    method: 'POST',
    data: {
      receivedDate: new Date().toISOString().slice(0, 10),
      amountCents: 100000,
      method: 'bank_transfer',
      idempotencyKey: crypto.randomUUID(),
    },
  });
  const settledList = await api<{ data: { installment: { status: string } } }>(
    page,
    `/api/v1/payment-installments/${first.id}/receipts`,
  );
  expect(settledList.status).toBe(200);
  const settled = settledList.data.data.installment;
  expect(settled.status).toBe('paid');

  // The detail dialog must skip the paid first installment and target the second one.
  await page.goto(`/contracts/${target.id}`);
  await page.getByRole('button', { name: '登记到款' }).click();
  const receiptDialog = page.getByRole('dialog', { name: '登记到款' });
  await expect(receiptDialog.getByText(/2\. 尾款 · 未收/)).toBeVisible();
  await receiptDialog.getByRole('button', { name: '取消' }).click();

  // Reverse the 100k bank receipt → first becomes partial again; original stays.
  const bigList = await api<{
    data: {
      items: Array<{
        id: number;
        amountCents: number;
        voidedAt: string | null;
        reversalOfReceiptId: number | null;
      }>;
    };
  }>(page, `/api/v1/payment-installments/${first.id}/receipts`);
  expect(bigList.status).toBe(200);
  const bigReceipts = bigList.data.data.items.filter(
    (receipt) =>
      receipt.amountCents === 100000 &&
      receipt.voidedAt === null &&
      receipt.reversalOfReceiptId === null,
  );
  expect(bigReceipts.length).toBeGreaterThan(0);
  await api(page, `/api/v1/payment-receipts/${bigReceipts[0].id}/reverse`, {
    method: 'POST',
    data: { receivedDate: new Date().toISOString().slice(0, 10), reason: `冲正-${STAMP}` },
  });
  const afterReverse = await api<{
    data: { installment: { status: string }; effectiveReceivedCents: number };
  }>(page, `/api/v1/payment-installments/${first.id}/receipts`);
  expect(afterReverse.status).toBe(200);

  // Double reversal blocked.
  const duplicate = await api<{ error?: { code: string } }>(
    page,
    `/api/v1/payment-receipts/${bigReceipts[0].id}/reverse`,
    {
      method: 'POST',
      data: { receivedDate: new Date().toISOString().slice(0, 10), reason: '重复' },
    },
  );
  expect(duplicate.status).toBeGreaterThanOrEqual(400);

  // Ledger shows the contract rows.
  await page.goto('/payments?status=all');
  await expect(page.getByText(target.contractNo).first()).toBeVisible({ timeout: 15_000 });

  // UI detail shows receipts area for the first installment without errors.
  await page.goto(`/contracts/${target.id}`);
  await expect(page.getByRole('heading', { name: '收款记录' })).toBeVisible();
});
