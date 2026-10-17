import { expect, test, type Page } from '@playwright/test';
import { ADMIN, ensureBootstrap, login } from './helpers';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(180_000);

const STAMP = Date.now();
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
  const product = await api<{ data: { id: number } }>(page, '/api/v1/products', {
    method: 'POST',
    data: {
      brand: `UB${STAMP}`,
      model: `UM${STAMP}`,
      name: `撤销验收产品-${STAMP}`,
      category: '测试',
      inventoryMode: 'none',
    },
  });
  expect(product.status, JSON.stringify(product.body)).toBe(201);
  const productId = (product.body as { data: { id: number } }).data.id;

  const contract = await api<{ data: { id: number } }>(page, '/api/v1/contracts', {
    method: 'POST',
    data: { title: `撤销验收合同-${STAMP}`, amountCents: 100000 },
  });
  expect(contract.status, JSON.stringify(contract.body)).toBe(201);
  const contractId = (contract.body as { data: { id: number } }).data.id;

  const org = await api<{ data: { id: number } }>(page, '/api/v1/organization-units', {
    method: 'POST',
    data: { type: 'university', name: `撤销验收客户-${STAMP}` },
  });
  const orgId = (org.body as { data: { id: number } }).data.id;
  await api(page, `/api/v1/contracts/${contractId}/parties`, {
    method: 'PUT',
    data: {
      parties: [
        { organizationUnitId: orgId, role: 'buyer', nameSnapshot: `买方-${STAMP}` },
        { organizationUnitId: orgId, role: 'end_user', nameSnapshot: `用户组-${STAMP}` },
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
  return (delivery.body as { data: { id: number; deliveryNo: string } }).data;
}

async function seedReceipt(page: Page) {
  const supplier = await api<{ data: { id: number } }>(page, '/api/v1/suppliers', {
    method: 'POST',
    data: { name: `撤销验收供应商-${STAMP}` },
  });
  const supplierId = (supplier.body as { data: { id: number } }).data.id;
  const product = await api<{ data: { id: number } }>(page, '/api/v1/products', {
    method: 'POST',
    data: {
      brand: `RB${STAMP}`,
      model: `RM${STAMP}`,
      name: `撤销验收采购品-${STAMP}`,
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
      items: [{ purchaseOrderItemId: poData.items[0]!.id, serialNos: [`SN-E2E-${STAMP}`] }],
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
  await openUndoDialogFromFilteredRow(page, 'delivery_order.created', '检查撤回发货');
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
  await openUndoDialogFromFilteredRow(page, 'goods_receipt.confirm', '检查撤回收货');
  await expect(page.getByText(/收货单 GR/)).toBeVisible();
  await page.getByTestId('undo-reason').fill('收货误录，桌面验收撤回');
  await page.getByRole('button', { name: '确认撤回收货' }).click();
  await expect(page.getByText('该次收货已撤回')).toBeVisible({ timeout: 20_000 });
});
