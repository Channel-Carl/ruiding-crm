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

let adminCookieValue = '';

async function adminCookie(): Promise<string> {
  if (adminCookieValue) return adminCookieValue;
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'item-root',
      displayName: '明细管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'item-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

async function json<T>(response: Response): Promise<T> {
  return response.json() as Promise<T>;
}

/** 只读合同、没有编辑权的账号，用于验证补挂产品的权限边界。 */
async function contractViewer(cookie: string, username: string): Promise<string> {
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
  const account = (await json<{ data: { id: number; rowVersion: number } }>(created)).data;
  const permissions = await call(`/api/v1/system/accounts/${account.id}/permissions`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      rowVersion: account.rowVersion,
      permissions: PERMISSION_MODULES.map((moduleName) => ({
        module: moduleName,
        canView: moduleName === 'contract',
        canEdit: false,
        canArchive: false,
      })),
    }),
  });
  expect(permissions.status).toBe(200);
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password: 'TempPassword12' }),
  });
  const viewerCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  await call('/api/v1/auth/change-password', {
    method: 'POST',
    headers: { Cookie: viewerCookie },
    body: JSON.stringify({ currentPassword: 'TempPassword12', newPassword: 'ChangedPass1234' }),
  });
  return viewerCookie;
}

async function createProduct(
  cookie: string,
  stamp: string,
  inventoryMode?: 'serial' | 'batch' | 'none',
): Promise<number> {
  const response = await call('/api/v1/products', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      brand: `IPB-${stamp}`,
      model: `IPM-${stamp}`,
      name: '明细产品',
      category: '测试',
      createsCustomerAsset: false,
      ...(inventoryMode ? { inventoryMode } : {}),
    }),
  });
  expect(response.status).toBe(201);
  return (await json<{ data: { id: number } }>(response)).data.id;
}

interface ItemPayload {
  seqNo: number;
  productId?: number;
  brandSnapshot?: string;
  modelSnapshot?: string;
  description?: string;
  quantity?: number;
  unitPriceCents?: number;
  warrantyMonths?: number;
  warrantyStartRule?: string;
}

async function draftWithItems(
  cookie: string,
  stamp: string,
  items: ItemPayload[],
): Promise<{ contractId: number; itemsResponse: Response }> {
  const created = await call('/api/v1/contracts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ title: `明细合同-${stamp}`, amountCents: 100000 }),
  });
  expect(created.status).toBe(201);
  const contract = (await json<{ data: { id: number; rowVersion: number } }>(created)).data;
  const itemsResponse = await call(`/api/v1/contracts/${contract.id}/items`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({ items, rowVersion: contract.rowVersion }),
  });
  return { contractId: contract.id, itemsResponse };
}

/** 签署一份只含手打明细（无产品关联）的合同，复现历史数据的形态。 */
async function signedContractWithUnlinkedItem(
  cookie: string,
  stamp: string,
): Promise<{ contractId: number; itemId: number }> {
  const productId = await createProduct(cookie, `${stamp}-base`, 'serial');
  const created = await call('/api/v1/contracts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ title: `补挂合同-${stamp}`, amountCents: 100000 }),
  });
  const contract = (await json<{ data: { id: number; rowVersion: number } }>(created)).data;
  let rowVersion = contract.rowVersion;

  const items = await call(`/api/v1/contracts/${contract.id}/items`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      items: [
        {
          seqNo: 1,
          productId,
          brandSnapshot: '手打品牌',
          modelSnapshot: '手打型号',
          description: '手打明细',
          quantity: 2,
          unitPriceCents: 50000,
          warrantyMonths: 12,
          warrantyStartRule: 'installation',
        },
      ],
      rowVersion,
    }),
  });
  expect(items.status).toBe(200);
  rowVersion = (await json<{ data: { rowVersion: number } }>(items)).data.rowVersion;

  const plan = await call(`/api/v1/contracts/${contract.id}/payment-installments`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      items: [{ seqNo: 1, name: '全款', dueDate: '2026-09-30', amountCents: 100000 }],
      rowVersion,
    }),
  });
  expect(plan.status).toBe(200);
  // 回款计划接口只回期次，合同行版本需要重新读取。
  rowVersion = (
    await json<{ data: { rowVersion: number } }>(
      await call(`/api/v1/contracts/${contract.id}`, { headers: { Cookie: cookie } }),
    )
  ).data.rowVersion;

  const signed = await call(`/api/v1/contracts/${contract.id}/sign`, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ signDate: '2026-09-10', rowVersion }),
  });
  expect(signed.status).toBe(200);

  // 迁移期的历史明细没有产品关联，这里直接复原那个形态。
  await env.DB.prepare('UPDATE contract_item SET product_id = NULL WHERE contract_id = ?')
    .bind(contract.id)
    .run();
  const item = await env.DB.prepare(
    'SELECT id FROM contract_item WHERE contract_id = ? ORDER BY seq_no LIMIT 1',
  )
    .bind(contract.id)
    .first<{ id: number }>();
  return { contractId: contract.id, itemId: item!.id };
}

describe('合同明细必须挂产品（Phase 2）', () => {
  it('rejects a line item without a product', async () => {
    const cookie = await adminCookie();
    const { itemsResponse } = await draftWithItems(cookie, `${Date.now()}-a`, [
      {
        seqNo: 1,
        brandSnapshot: '手打品牌',
        modelSnapshot: '手打型号',
        description: '手打明细',
        quantity: 1,
        unitPriceCents: 100000,
      },
    ]);
    expect(itemsResponse.status).toBe(422);
    expect((await json<{ error: { code: string } }>(itemsResponse)).error.code).toBe(
      'VALIDATION_ERROR',
    );
  });

  it('rejects a product whose inventory mode is not configured and accepts 非库存品', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-b`;
    const unconfigured = await createProduct(cookie, `${stamp}-1`);
    const unconfiguredItems = await draftWithItems(cookie, `${stamp}-1`, [
      { seqNo: 1, productId: unconfigured, quantity: 1, unitPriceCents: 100000 },
    ]);
    expect(unconfiguredItems.itemsResponse.status).toBe(422);
    expect(
      (await json<{ error: { code: string } }>(unconfiguredItems.itemsResponse)).error.code,
    ).toBe('PRODUCT_SUPPLY_UNCONFIGURED');

    const nonStock = await createProduct(cookie, `${stamp}-2`, 'none');
    const nonStockItems = await draftWithItems(cookie, `${stamp}-2`, [
      { seqNo: 1, productId: nonStock, quantity: 1, unitPriceCents: 100000 },
    ]);
    expect(nonStockItems.itemsResponse.status).toBe(200);
  });

  it('rejects an inactive product', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-c`;
    const productId = await createProduct(cookie, stamp, 'batch');
    const deactivated = await call(`/api/v1/products/${productId}/deactivate`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: 1 }),
    });
    expect(deactivated.status).toBe(200);

    const { itemsResponse } = await draftWithItems(cookie, stamp, [
      { seqNo: 1, productId, quantity: 1, unitPriceCents: 100000 },
    ]);
    expect(itemsResponse.status).toBe(422);
    expect((await json<{ error: { code: string } }>(itemsResponse)).error.code).toBe(
      'VALIDATION_ERROR',
    );
  });
});

describe('已签合同补挂产品（Phase 3）', () => {
  it('links a product without touching quantity, price or snapshots', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-d`;
    const { contractId, itemId } = await signedContractWithUnlinkedItem(cookie, stamp);
    const consumable = await createProduct(cookie, `${stamp}-link`, 'batch');

    const before = await json<{ data: { rowVersion: number } }>(
      await call(`/api/v1/contracts/${contractId}`, { headers: { Cookie: cookie } }),
    );

    const linked = await call(`/api/v1/contracts/${contractId}/items/${itemId}/link-product`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ productId: consumable, rowVersion: before.data.rowVersion }),
    });
    expect(linked.status).toBe(200);
    const body = await json<{
      data: {
        rowVersion: number;
        items: Array<{
          id: number;
          productId: number | null;
          quantity: number;
          unitPriceCents: number;
          amountCents: number;
          brandSnapshot: string;
          modelSnapshot: string;
        }>;
      };
    }>(linked);
    const item = body.data.items.find((row) => row.id === itemId);
    expect(item).toMatchObject({
      productId: consumable,
      quantity: 2,
      unitPriceCents: 50000,
      amountCents: 100000,
      brandSnapshot: '手打品牌',
      modelSnapshot: '手打型号',
    });
    expect(body.data.rowVersion).toBe(before.data.rowVersion + 1);

    expect(
      await env.DB.prepare(
        `SELECT COUNT(*) AS count FROM audit_log
         WHERE entity_type = 'contract' AND entity_id = ? AND action = 'contract.item.link_product'`,
      )
        .bind(contractId)
        .first<{ count: number }>(),
    ).toMatchObject({ count: 1 });

    // 已经挂过产品的行不能重复补挂。
    const duplicate = await call(`/api/v1/contracts/${contractId}/items/${itemId}/link-product`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ productId: consumable, rowVersion: body.data.rowVersion }),
    });
    expect(duplicate.status).toBe(409);
    expect((await json<{ error: { code: string } }>(duplicate)).error.code).toBe(
      'CONTRACT_ITEM_ALREADY_LINKED',
    );
  });

  it('rejects linking on a draft contract', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-e`;
    const productId = await createProduct(cookie, `${stamp}-1`, 'batch');
    const { contractId, itemsResponse } = await draftWithItems(cookie, stamp, [
      { seqNo: 1, productId, quantity: 1, unitPriceCents: 100000 },
    ]);
    const itemsBody = await json<{
      data: { rowVersion: number; items: Array<{ id: number }> };
    }>(itemsResponse);

    const linked = await call(
      `/api/v1/contracts/${contractId}/items/${itemsBody.data.items[0]!.id}/link-product`,
      {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ productId, rowVersion: itemsBody.data.rowVersion }),
      },
    );
    expect(linked.status).toBe(409);
    expect((await json<{ error: { code: string } }>(linked)).error.code).toBe(
      'CONTRACT_STATUS_TRANSITION_INVALID',
    );
  });

  it('rejects a product without a configured inventory mode', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-f`;
    const { contractId, itemId } = await signedContractWithUnlinkedItem(cookie, stamp);
    const unconfigured = await createProduct(cookie, `${stamp}-plain`);
    const before = await json<{ data: { rowVersion: number } }>(
      await call(`/api/v1/contracts/${contractId}`, { headers: { Cookie: cookie } }),
    );

    const linked = await call(`/api/v1/contracts/${contractId}/items/${itemId}/link-product`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ productId: unconfigured, rowVersion: before.data.rowVersion }),
    });
    expect(linked.status).toBe(422);
    expect((await json<{ error: { code: string } }>(linked)).error.code).toBe(
      'PRODUCT_SUPPLY_UNCONFIGURED',
    );
  });

  it('requires contract edit permission', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-g`;
    const { contractId, itemId } = await signedContractWithUnlinkedItem(cookie, stamp);
    const consumable = await createProduct(cookie, `${stamp}-link`, 'batch');
    const viewer = await contractViewer(cookie, `viewer-${stamp}`);
    const before = await json<{ data: { rowVersion: number } }>(
      await call(`/api/v1/contracts/${contractId}`, {
        headers: { Cookie: cookie },
      }),
    );

    const linked = await call(`/api/v1/contracts/${contractId}/items/${itemId}/link-product`, {
      method: 'POST',
      headers: { Cookie: viewer },
      body: JSON.stringify({ productId: consumable, rowVersion: before.data.rowVersion }),
    });
    expect(linked.status).toBe(403);
  });
});
