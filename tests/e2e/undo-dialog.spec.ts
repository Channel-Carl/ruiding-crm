import { expect, test, type Page } from '@playwright/test';
import { ADMIN, ensureBootstrap, login } from './helpers';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(180_000);

const BASE = 'http://127.0.0.1:8788';
let sessionToken = '';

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

async function api<T>(page: Page, path: string, init: RequestInit = {}) {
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
  return { status: response.status(), body: (await response.json()) as T };
}

async function contractRowVersion(page: Page, id: number): Promise<number> {
  const detail = await api<{ data: { rowVersion: number } }>(page, `/api/v1/contracts/${id}`);
  return (detail.body as { data: { rowVersion: number } }).data.rowVersion;
}

/** Quantity-only product so the delivery needs neither a serial nor a batch. */
async function seedDelivery(page: Page) {
  const stamp = crypto.randomUUID().slice(0, 8);
  const product = await api<{ data: { id: number } }>(page, '/api/v1/products', {
    method: 'POST',
    data: {
      brand: `UB${stamp}`,
      model: `UM${stamp}`,
      name: `撤销验收产品-${stamp}`,
      category: '测试',
      inventoryMode: 'none',
    },
  });
  expect(product.status, JSON.stringify(product.body)).toBe(201);
  const productId = (product.body as { data: { id: number } }).data.id;

  const contract = await api<{ data: { id: number } }>(page, '/api/v1/contracts', {
    method: 'POST',
    data: { title: `撤销验收合同-${stamp}`, amountCents: 100000 },
  });
  expect(contract.status, JSON.stringify(contract.body)).toBe(201);
  const contractId = (contract.body as { data: { id: number } }).data.id;

  const org = await api<{ data: { id: number } }>(page, '/api/v1/organization-units', {
    method: 'POST',
    data: { type: 'university', name: `撤销验收客户-${stamp}` },
  });
  const orgId = (org.body as { data: { id: number } }).data.id;
  await api(page, `/api/v1/contracts/${contractId}/parties`, {
    method: 'PUT',
    data: {
      parties: [
        { organizationUnitId: orgId, role: 'buyer', nameSnapshot: `买方-${stamp}` },
        { organizationUnitId: orgId, role: 'end_user', nameSnapshot: `用户组-${stamp}` },
      ],
      rowVersion: await contractRowVersion(page, contractId),
    },
  });
  await api(page, `/api/v1/contracts/${contractId}/items`, {
    method: 'PUT',
    data: {
      items: [
        {
          seqNo: 1,
          productId,
          brandSnapshot: 'UB',
          modelSnapshot: 'UM',
          description: '撤销验收明细',
          quantity: 1,
          unitPriceCents: 100000,
        },
      ],
      rowVersion: await contractRowVersion(page, contractId),
    },
  });
  await api(page, `/api/v1/contracts/${contractId}/payment-installments`, {
    method: 'PUT',
    data: {
      items: [{ seqNo: 1, name: '全款', dueDate: '2026-12-31', amountCents: 100000 }],
      rowVersion: await contractRowVersion(page, contractId),
    },
  });
  await api(page, `/api/v1/contracts/${contractId}/sign`, {
    method: 'POST',
    data: { signDate: '2026-10-01', rowVersion: await contractRowVersion(page, contractId) },
  });
  await api(page, `/api/v1/contracts/${contractId}/start-performance`, {
    method: 'POST',
    data: { rowVersion: await contractRowVersion(page, contractId) },
  });

  const detail = await api<{ data: { items: Array<{ id: number }> } }>(
    page,
    `/api/v1/contracts/${contractId}`,
  );
  const contractItemId = (detail.body as { data: { items: Array<{ id: number }> } }).data.items[0]!
    .id;
  const delivery = await api<{ data: { id: number; deliveryNo: string } }>(
    page,
    '/api/v1/deliveries',
    {
      method: 'POST',
      data: {
        contractId,
        shippedDate: '2026-10-05',
        items: [{ contractItemId, quantity: 1 }],
        idempotencyKey: crypto.randomUUID(),
      },
    },
  );
  expect(delivery.status, JSON.stringify(delivery.body)).toBe(201);
  return { ...(delivery.body as { data: { id: number; deliveryNo: string } }).data, contractId };
}

async function seedReceipt(page: Page) {
  const stamp = crypto.randomUUID().slice(0, 8);
  const supplier = await api<{ data: { id: number } }>(page, '/api/v1/suppliers', {
    method: 'POST',
    data: { name: `撤销验收供应商-${stamp}` },
  });
  const supplierId = (supplier.body as { data: { id: number } }).data.id;
  const product = await api<{ data: { id: number } }>(page, '/api/v1/products', {
    method: 'POST',
    data: {
      brand: `RB${stamp}`,
      model: `RM${stamp}`,
      name: `撤销验收采购品-${stamp}`,
      category: '测试',
      inventoryMode: 'serial',
      createsCustomerAsset: true,
    },
  });
  expect(product.status, JSON.stringify(product.body)).toBe(201);
  const productId = (product.body as { data: { id: number } }).data.id;
  const po = await api<{ data: { id: number } }>(page, '/api/v1/purchase-orders', {
    method: 'POST',
    data: {
      supplierId,
      items: [{ productId, orderedQuantity: 1, unitPriceCents: 50000 }],
    },
  });
  expect(po.status, JSON.stringify(po.body)).toBe(201);
  const poId = (po.body as { data: { id: number } }).data.id;
  const poDetail = await api<{
    data: { order: { row_version: number }; items: Array<{ id: number }> };
  }>(page, `/api/v1/purchase-orders/${poId}`);
  const poData = (
    poDetail.body as {
      data: { order: { row_version: number }; items: Array<{ id: number }> };
    }
  ).data;
  const ordered = await api(page, `/api/v1/purchase-orders/${poId}/order`, {
    method: 'POST',
    data: { rowVersion: poData.order.row_version, orderDate: '2026-10-01' },
  });
  expect(ordered.status, JSON.stringify(ordered.body)).toBe(200);
  const receipt = await api<{ data: { id: number } }>(page, '/api/v1/goods-receipts', {
    method: 'POST',
    data: {
      purchaseOrderId: poId,
      receiptDate: '2026-10-08',
      items: [
        {
          purchaseOrderItemId: poData.items[0]!.id,
          quantity: 1,
          qualityStatus: 'qualified',
          inventoryMode: 'serial',
        },
      ],
      idempotencyKey: crypto.randomUUID(),
    },
  });
  expect(receipt.status, JSON.stringify(receipt.body)).toBe(201);
  const receiptId = (receipt.body as { data: { id: number } }).data.id;
  const confirm = await api(page, `/api/v1/goods-receipts/${receiptId}/confirm`, {
    method: 'POST',
    data: {
      items: [{ purchaseOrderItemId: poData.items[0]!.id, serialNos: [`SN-E2E-${stamp}`] }],
    },
  });
  expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
  return { receiptId };
}

async function openUndoDialogFromFilteredRow(page: Page, action: string, checkLabel: string) {
  await page.goto(`/system/audit?action=${encodeURIComponent(action)}`);
  await page.getByRole('button', { name: '查看详情 >' }).first().click();
  await page.getByRole('button', { name: checkLabel }).click();
  await expect(page.getByTestId('undo-reason')).toBeVisible();
}

test('desktop: withdraw a mis-entered delivery from the operation record', async ({ page }) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  const delivery = await seedDelivery(page);
  await openUndoDialogFromFilteredRow(page, 'delivery_order.created', '撤回发货');
  await expect(page.getByText(`发货单 ${delivery.deliveryNo}`)).toBeVisible();
  await page.getByTestId('undo-reason').fill('发货误录，桌面验收撤回');
  await page.getByRole('button', { name: '确认撤回发货' }).click();
  await expect(page.getByText('该次发货已撤回')).toBeVisible({ timeout: 20_000 });
});

test('desktop: withdraw a mis-entered receipt confirmation from the operation record', async ({
  page,
}) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  await seedReceipt(page);
  await openUndoDialogFromFilteredRow(page, 'goods_receipt.confirm', '撤回收货');
  await expect(page.getByText(/收货单 GR/)).toBeVisible();
  await page.getByTestId('undo-reason').fill('收货误录，桌面验收撤回');
  await page.getByRole('button', { name: '确认撤回收货' }).click();
  await expect(page.getByText('该次收货已撤回')).toBeVisible({ timeout: 20_000 });
});

test('desktop: global relations shows exact delivery operations and preserves the view after undo', async ({
  page,
}) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  const delivery = await seedDelivery(page);
  await page.goto(`/#relations/delivery_order/${delivery.id}`);
  await page.getByRole('button', { name: '操作记录', exact: true }).click();
  const records = page.locator('.entity-audit-records');
  await expect(records.getByRole('button', { name: '撤回发货', exact: true })).toBeVisible();
  await expect(records.locator('.audit-record')).toHaveCount(1);
  await page.locator('.zoom-btn').last().click();
  const transform = await page.locator('.transform-layer').getAttribute('style');
  const zoom = await page.locator('.zoom-text').textContent();
  await records.getByRole('button', { name: '撤回发货', exact: true }).click();
  await page.getByRole('button', { name: '确认撤回发货' }).click();
  await expect(page.getByText('请填写撤销原因', { exact: true })).toBeVisible();
  await page.getByTestId('undo-reason').fill('联查入口发货误录撤回');
  const refreshed = page.waitForResponse(
    (response) => response.url().includes('/api/v1/relations?') && response.status() === 200,
  );
  await page.getByRole('button', { name: '确认撤回发货' }).click();
  await expect(page.getByText('该次发货已撤回')).toBeVisible();
  await refreshed;
  await expect(page.locator('.zoom-text')).toHaveText(zoom!);
  await expect(page.locator('.transform-layer')).toHaveAttribute('style', transform!);
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '撤回发货', exact: true })).toBeHidden();
  await expect(records.getByText('已撤销', { exact: true })).toBeVisible();
  await expect(records.getByRole('button', { name: '撤回发货', exact: true })).toHaveCount(0);
  await expect(records.getByText('联查入口发货误录撤回', { exact: false })).toBeVisible();
  await page.screenshot({
    path: 'output/playwright/relations-delivery-undo-desktop.png',
    fullPage: true,
  });
});

test('desktop: global relations receipt undo uses the same dialog and can open its exact undo record', async ({
  page,
}) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  const receipt = await seedReceipt(page);
  await page.goto(`/#relations/goods_receipt/${receipt.receiptId}`);
  await page.getByRole('button', { name: '操作记录', exact: true }).click();
  await page
    .locator('.entity-audit-records')
    .getByRole('button', { name: '撤回收货', exact: true })
    .click();
  await page.getByTestId('undo-reason').fill('联查入口收货误录撤回');
  await page.getByRole('button', { name: '确认撤回收货' }).click();
  await expect(page.getByText('该次收货已撤回')).toBeVisible();
  await page.getByRole('button', { name: '查看撤销记录', exact: true }).click();
  const records = page.locator('.entity-audit-records');
  await expect(records.getByRole('button', { name: '返回全部操作记录' })).toBeVisible();
  await expect(records.locator('.audit-record')).toHaveCount(1);
  await expect(records.getByText('原因：联查入口收货误录撤回')).toBeVisible();
  await records.getByRole('button', { name: '返回全部操作记录' }).click();
  await expect(records.getByText('已撤销', { exact: true })).toBeVisible();
});

test('desktop: global relations blocks payment undo until contract completion is undone', async ({
  page,
}) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  const delivery = await seedDelivery(page);
  const installments = await api<{ data: { items: { id: number }[] } }>(
    page,
    `/api/v1/contracts/${delivery.contractId}/payment-installments`,
  );
  const installmentId = (installments.body as { data: { items: { id: number }[] } }).data.items[0]!
    .id;
  const receipt = await api<{ data: { id: number } }>(
    page,
    `/api/v1/payment-installments/${installmentId}/receipts`,
    {
      method: 'POST',
      data: {
        amountCents: 100000,
        receivedDate: '2026-10-19',
        idempotencyKey: crypto.randomUUID(),
      },
    },
  );
  expect(receipt.status, JSON.stringify(receipt.body)).toBe(201);
  const receiptId = (receipt.body as { data: { id: number } }).data.id;
  const complete = await api(page, `/api/v1/contracts/${delivery.contractId}/complete`, {
    method: 'POST',
    data: {
      rowVersion: await contractRowVersion(page, delivery.contractId),
      overrideUnmetConditions: true,
      completionNote: '联查撤销验收提前完成',
    },
  });
  expect(complete.status, JSON.stringify(complete.body)).toBe(200);
  await page.goto(`/#relations/payment_receipt/${receiptId}`);
  await page.getByRole('button', { name: '操作记录', exact: true }).click();
  await page
    .locator('.entity-audit-records')
    .getByRole('button', { name: '撤回到款', exact: true })
    .click();
  await expect(page.getByRole('button', { name: '确认撤回到款' })).toBeDisabled();
  await expect(
    page.getByRole('dialog', { name: '撤回到款', exact: true }).getByText(/已完成/),
  ).toBeVisible();
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.goto(`/#relations/contract/${delivery.contractId}`);
  await page.getByRole('button', { name: '操作记录', exact: true }).click();
  await page
    .locator('.entity-audit-records')
    .getByRole('button', { name: '撤销合同完成', exact: true })
    .click();
  await page.getByTestId('undo-reason').fill('先撤合同完成，再处理误录到款');
  await page.getByRole('button', { name: '确认撤销完成' }).click();
  await expect(page.getByText('该次合同完成已撤销')).toBeVisible();
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.goto(`/#relations/payment_receipt/${receiptId}`);
  await page.getByRole('button', { name: '操作记录', exact: true }).click();
  await page
    .locator('.entity-audit-records')
    .getByRole('button', { name: '撤回到款', exact: true })
    .click();
  await page.getByTestId('undo-reason').fill('联查入口到款误录撤回');
  await page.getByRole('button', { name: '确认撤回到款' }).click();
  await expect(page.getByText('该笔到款已作废')).toBeVisible();
});

test('desktop: global relations operation records show load errors and recover on retry', async ({
  page,
}) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  const receipt = await seedReceipt(page);
  let failOnce = true;
  await page.route('**/api/v1/system/audit-logs?**', async (route) => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: '验收模拟加载失败' } }),
      });
    } else await route.continue();
  });
  await page.goto(`/#relations/goods_receipt/${receipt.receiptId}`);
  await page.getByRole('button', { name: '操作记录', exact: true }).click();
  const records = page.locator('.entity-audit-records');
  await expect(records.getByText('验收模拟加载失败')).toBeVisible();
  await expect(records.getByText('暂无操作记录。')).toHaveCount(0);
  await records.getByRole('button', { name: '重新加载', exact: true }).click();
  await expect(records.getByRole('button', { name: '撤回收货', exact: true })).toBeVisible();
  await expect(records.getByText('验收模拟加载失败')).toHaveCount(0);
});
