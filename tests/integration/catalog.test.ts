import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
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
  const response = await worker.fetch(new Request(`https://localhost${path}`, { ...init, headers }), env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

function cookieFrom(response: Response): string {
  const header = response.headers.get('set-cookie') ?? '';
  const match = header.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ?? '';
}

async function setupAdmin(): Promise<string> {
  const created = await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({ username: 'root', displayName: '系统管理员', password: 'LocalDevPassw0rd!' }),
  });
  expect([201, 409]).toContain(created.status);
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
  });
  expect(login.status).toBe(200);
  return `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
}

describe('product and research topic catalog', () => {
  it('C01/C03/C04: duplicate products, inactive selectors, and read-only users', async () => {
    const adminCookie = await setupAdmin();
    const created = await call('/api/v1/products', {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({
        brand: 'EcoFlux',
        model: 'EF-100',
        name: '土壤通量分析仪',
        category: '土壤通量',
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { data: { id: number; rowVersion: number } };

    const duplicate = await call('/api/v1/products', {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({
        brand: 'eco-flux',
        model: 'EF 100',
        name: '重复产品',
        category: '土壤通量',
      }),
    });
    expect(duplicate.status).toBe(409);
    const duplicateBody = (await duplicate.json()) as { error: { code: string; fields?: { existingName?: string } } };
    expect(duplicateBody.error.code).toBe('DUPLICATE_PRODUCT');
    expect(duplicateBody.error.fields?.existingName).toBe('土壤通量分析仪');

    const deactivated = await call(`/api/v1/products/${createdBody.data.id}/deactivate`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({ rowVersion: createdBody.data.rowVersion }),
    });
    expect(deactivated.status).toBe(200);

    const activeList = (await (await call('/api/v1/products', { headers: { Cookie: adminCookie } })).json()) as {
      data: { items: Array<{ id: number }> };
    };
    expect(activeList.data.items.some((item) => item.id === createdBody.data.id)).toBe(false);

    const history = await call(`/api/v1/products/${createdBody.data.id}`, { headers: { Cookie: adminCookie } });
    expect(history.status).toBe(200);
    const historyBody = (await history.json()) as { data: { isActive: boolean; name: string } };
    expect(historyBody.data.isActive).toBe(false);
    expect(historyBody.data.name).toBe('土壤通量分析仪');

    const withInactive = (await (
      await call('/api/v1/products?includeInactive=true', { headers: { Cookie: adminCookie } })
    ).json()) as { data: { items: Array<{ id: number; isActive: boolean }> } };
    expect(withInactive.data.items.some((item) => item.id === createdBody.data.id && !item.isActive)).toBe(true);

    const user = await call('/api/v1/system/accounts', {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({
        username: 'reader.one',
        displayName: '只读用户',
        temporaryPassword: 'TempPassword12',
        isAdmin: false,
      }),
    });
    expect(user.status).toBe(201);
    const userLogin = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'reader.one', password: 'TempPassword12' }),
    });
    expect(userLogin.status).toBe(200);
    const userCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(userLogin)}`;
    const changed = await call('/api/v1/auth/change-password', {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: JSON.stringify({ currentPassword: 'TempPassword12', newPassword: 'ChangedPass1234' }),
    });
    expect(changed.status).toBe(200);
    const readable = await call('/api/v1/products?includeInactive=true', { headers: { Cookie: userCookie } });
    expect(readable.status).toBe(200);
    const forbidden = await call('/api/v1/products', {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: JSON.stringify({
        brand: 'PlantSpec',
        model: 'PS-200',
        name: '光合仪',
        category: '植物生理',
      }),
    });
    expect(forbidden.status).toBe(403);
  });

  it('C02: cannot move a topic under itself or a descendant', async () => {
    const adminCookie = await setupAdmin();
    const root = await call('/api/v1/research-topics', {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({ name: '碳循环', sortOrder: 10 }),
    });
    expect(root.status).toBe(201);
    const rootId = ((await root.json()) as { data: { id: number } }).data.id;

    const child = await call('/api/v1/research-topics', {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({ name: '土壤呼吸', parentId: rootId, sortOrder: 20 }),
    });
    expect(child.status).toBe(201);
    const childId = ((await child.json()) as { data: { id: number } }).data.id;

    const leaf = await call('/api/v1/research-topics', {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({ name: '涡度相关', parentId: childId, sortOrder: 30 }),
    });
    expect(leaf.status).toBe(201);
    const leafId = ((await leaf.json()) as { data: { id: number } }).data.id;

    const treeBefore = await call('/api/v1/research-topics/tree?includeInactive=true', {
      headers: { Cookie: adminCookie },
    });
    const beforeData = ((await treeBefore.json()) as { data: unknown }).data;

    const selfMove = await call(`/api/v1/research-topics/${rootId}/move`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({ parentId: rootId, rowVersion: 1 }),
    });
    expect(selfMove.status).toBe(422);

    const descendantMove = await call(`/api/v1/research-topics/${rootId}/move`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({ parentId: leafId, rowVersion: 1 }),
    });
    expect(descendantMove.status).toBe(422);
    const descendantBody = (await descendantMove.json()) as { error: { code: string } };
    expect(descendantBody.error.code).toBe('TREE_CYCLE');

    const treeAfter = await call('/api/v1/research-topics/tree?includeInactive=true', {
      headers: { Cookie: adminCookie },
    });
    const afterData = ((await treeAfter.json()) as { data: unknown }).data;
    expect(afterData).toEqual(beforeData);

    const deactivated = await call(`/api/v1/research-topics/${rootId}/deactivate`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({ rowVersion: 1 }),
    });
    expect(deactivated.status).toBe(200);
    const selector = (await (await call('/api/v1/research-topics/tree', { headers: { Cookie: adminCookie } })).json()) as {
      data: Array<{ id: number; name: string }>;
    };
    expect(selector.data.some((item) => item.id === rootId)).toBe(false);
    expect(selector.data.some((item) => item.name === '土壤呼吸')).toBe(true);
  });

  it('C05: multi-channel suppliers (direct manufacturer + general agent) and query filtering', async () => {
    const adminCookie = await setupAdmin();

    // Create 2 suppliers
    const s1Res = await call('/api/v1/suppliers', {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({
        name: '原厂制造仪器商',
        countryRegion: 'CN',
        defaultCurrency: 'CNY',
      }),
    });
    expect(s1Res.status).toBe(201);
    const s1 = ((await s1Res.json()) as { data: { id: number } }).data;

    const s2Res = await call('/api/v1/suppliers', {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({
        name: '大中华区总代贸易商',
        countryRegion: 'CN',
        defaultCurrency: 'CNY',
      }),
    });
    expect(s2Res.status).toBe(201);
    const s2 = ((await s2Res.json()) as { data: { id: number } }).data;

    // Create product with both suppliers
    const created = await call('/api/v1/products', {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: JSON.stringify({
        brand: 'MultiBrand',
        model: 'MB-2000',
        name: '多渠道色谱仪',
        category: '色谱',
        suppliers: [
          { supplierId: s1.id, isDefault: true, remark: '直采原厂' },
          { supplierId: s2.id, isDefault: false, remark: '国内总代' },
        ],
      }),
    });
    expect(created.status).toBe(201);
    const prod = ((await created.json()) as { data: { id: number; supplierId: number; suppliers: Array<{ supplierId: number; isDefault: boolean; remark: string }> } }).data;
    expect(prod.supplierId).toBe(s1.id);
    expect(prod.suppliers.length).toBe(2);
    expect(prod.suppliers.find((s) => s.supplierId === s1.id)?.isDefault).toBe(true);
    expect(prod.suppliers.find((s) => s.supplierId === s2.id)?.isDefault).toBe(false);

    // Query by default supplier s1
    const listS1 = await call(`/api/v1/products?supplierId=${s1.id}`, { headers: { Cookie: adminCookie } });
    expect(listS1.status).toBe(200);
    const itemsS1 = ((await listS1.json()) as { data: { items: Array<{ id: number }> } }).data.items;
    expect(itemsS1.some((it) => it.id === prod.id)).toBe(true);

    // Query by secondary supplier s2 (domestic general agent)
    const listS2 = await call(`/api/v1/products?supplierId=${s2.id}`, { headers: { Cookie: adminCookie } });
    expect(listS2.status).toBe(200);
    const itemsS2 = ((await listS2.json()) as { data: { items: Array<{ id: number }> } }).data.items;
    expect(itemsS2.some((it) => it.id === prod.id)).toBe(true);
  });
});
