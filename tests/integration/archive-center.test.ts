import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const origin = env.APP_ORIGIN;

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Origin') && init.method && init.method !== 'GET') headers.set('Origin', origin);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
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
  return (
    response.headers.get('set-cookie')?.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1] ??
    ''
  );
}

async function adminCookie(): Promise<string> {
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'root',
      displayName: '系统管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
  });
  expect(login.status).toBe(200);
  return `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
}

describe('archive center', () => {
  it('lists archived records by type and title for administrators', async () => {
    const cookie = await adminCookie();
    const created = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: '归档中心测试大学' }),
    });
    const organization = (await created.json()) as { data: { id: number; rowVersion: number } };
    expect(created.status).toBe(201);
    const archived = await call(`/api/v1/organization-units/${organization.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: organization.data.rowVersion }),
    });
    expect(archived.status).toBe(200);

    const listed = await call('/api/v1/system/archive?type=organization_unit&q=归档中心测试', {
      headers: { Cookie: cookie },
    });
    expect(listed.status).toBe(200);
    const body = (await listed.json()) as {
      data: {
        items: Array<{
          entityType: string;
          entityId: number;
          title: string;
          archivedByName: string | null;
        }>;
      };
    };
    expect(body.data.items).toContainEqual(
      expect.objectContaining({
        entityType: 'organization_unit',
        entityId: organization.data.id,
        title: '归档中心测试大学',
        archivedByName: '系统管理员',
      }),
    );
  });

  it('requires an administrator', async () => {
    expect((await call('/api/v1/system/archive')).status).toBe(401);
  });

  it('loads an exact archived task or activity by id for deep links', async () => {
    const cookie = await adminCookie();
    const stamp = Date.now();
    const taskCreated = await call('/api/v1/tasks', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ title: `归档定向待办-${stamp}`, dueAt: '2026-09-30T08:00:00.000Z' }),
    });
    const task = (await taskCreated.json()) as { data: { id: number; rowVersion: number } };
    await call(`/api/v1/tasks/${task.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: task.data.rowVersion, reason: '定向链接测试' }),
    });

    const activityCreated = await call('/api/v1/activities', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ subject: `归档定向跟进-${stamp}`, content: '定向链接测试' }),
    });
    const activity = (await activityCreated.json()) as { data: { id: number; rowVersion: number } };
    await call(`/api/v1/activities/${activity.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: activity.data.rowVersion, reason: '定向链接测试' }),
    });

    const [taskResponse, activityResponse] = await Promise.all([
      call(`/api/v1/tasks?id=${task.data.id}&archived=true&page=1&pageSize=1`, {
        headers: { Cookie: cookie },
      }),
      call(`/api/v1/activities?id=${activity.data.id}&archived=true&page=1&pageSize=1`, {
        headers: { Cookie: cookie },
      }),
    ]);
    expect(taskResponse.status).toBe(200);
    expect(activityResponse.status).toBe(200);
    const taskBody = (await taskResponse.json()) as { data: { items: Array<{ id: number }> } };
    const activityBody = (await activityResponse.json()) as {
      data: { items: Array<{ id: number }> };
    };
    expect(taskBody.data.items.map((item) => item.id)).toEqual([task.data.id]);
    expect(activityBody.data.items.map((item) => item.id)).toEqual([activity.data.id]);
  });

  it('archives, lists in archive center, and restores supplier and purchase order', async () => {
    const cookie = await adminCookie();
    const stamp = Date.now();

    // 1. Supplier archive & restore
    const supplierRes = await call('/api/v1/suppliers', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: `归档测试供应商-${stamp}`,
        countryRegion: 'CN',
        defaultCurrency: 'CNY',
      }),
    });
    expect(supplierRes.status).toBe(201);
    const supplier = (await supplierRes.json()) as { data: { id: number; rowVersion: number } };

    const archiveSupplierRes = await call(`/api/v1/suppliers/${supplier.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: supplier.data.rowVersion }),
    });
    expect(archiveSupplierRes.status).toBe(200);

    // Should appear in Archive Center
    const archiveListRes = await call(`/api/v1/system/archive?type=supplier&q=归档测试供应商-${stamp}`, {
      headers: { Cookie: cookie },
    });
    expect(archiveListRes.status).toBe(200);
    const archiveList = (await archiveListRes.json()) as {
      data: { items: Array<{ entityType: string; entityId: number; title: string }> };
    };
    expect(archiveList.data.items).toContainEqual(
      expect.objectContaining({
        entityType: 'supplier',
        entityId: supplier.data.id,
        title: `归档测试供应商-${stamp}`,
      }),
    );

    // List suppliers without includeArchived excludes it
    const normalSuppliersRes = await call(`/api/v1/suppliers?q=归档测试供应商-${stamp}`, {
      headers: { Cookie: cookie },
    });
    const normalSuppliers = (await normalSuppliersRes.json()) as { data: { items: Array<{ id: number }> } };
    expect(normalSuppliers.data.items.some((s) => s.id === supplier.data.id)).toBe(false);

    // List suppliers with includeArchived includes it
    const withArchivedSuppliersRes = await call(`/api/v1/suppliers?includeArchived=true&q=归档测试供应商-${stamp}`, {
      headers: { Cookie: cookie },
    });
    const withArchivedSuppliers = (await withArchivedSuppliersRes.json()) as { data: { items: Array<{ id: number; archivedAt?: string | null }> } };
    const foundArchivedSupplier = withArchivedSuppliers.data.items.find((s) => s.id === supplier.data.id);
    expect(foundArchivedSupplier).toBeDefined();
    expect(foundArchivedSupplier?.archivedAt).toBeTruthy();

    // Restore supplier
    const restoreSupplierRes = await call(`/api/v1/suppliers/${supplier.data.id}/restore`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: supplier.data.rowVersion + 1, reason: '测试恢复' }),
    });
    expect(restoreSupplierRes.status).toBe(200);

    // Normal list includes it now
    const restoredSuppliersRes = await call(`/api/v1/suppliers?q=归档测试供应商-${stamp}`, {
      headers: { Cookie: cookie },
    });
    const restoredSuppliers = (await restoredSuppliersRes.json()) as { data: { items: Array<{ id: number; archivedAt?: string | null }> } };
    const foundRestoredSupplier = restoredSuppliers.data.items.find((s) => s.id === supplier.data.id);
    expect(foundRestoredSupplier).toBeDefined();
    expect(foundRestoredSupplier?.archivedAt).toBeNull();

    // 2. Purchase order archive & restore
    // Create a product for purchase order
    const prodRes = await call('/api/v1/products', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        brand: `品牌-${stamp}`,
        model: `型号-${stamp}`,
        name: `测试设备-${stamp}`,
        inventoryMode: 'serial',
        unit: '台',
        createsCustomerAsset: true,
      }),
    });
    const prod = (await prodRes.json()) as { data: { id: number } };

    const poRes = await call('/api/v1/purchase-orders', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        supplierId: supplier.data.id,
        currency: 'CNY',
        fxRate: 100_000_000,
        isDirectShip: false,
        items: [
          {
            productId: prod.data.id,
            orderedQuantity: 1,
            unitPriceCents: 50000,
            currency: 'CNY',
            fxRate: 100_000_000,
          },
        ],
      }),
    });
    expect(poRes.status).toBe(201);
    const poCreated = (await poRes.json()) as { data: { id: number } };

    const poDetailRes = await call(`/api/v1/purchase-orders/${poCreated.data.id}`, {
      headers: { Cookie: cookie },
    });
    expect(poDetailRes.status).toBe(200);
    const poDetail = (await poDetailRes.json()) as {
      data: { order: { id: number; order_no: string; row_version: number } };
    };
    const po = {
      id: poDetail.data.order.id,
      orderNo: poDetail.data.order.order_no,
      rowVersion: poDetail.data.order.row_version,
    };

    // Archive PO
    const archivePoRes = await call(`/api/v1/purchase-orders/${po.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: po.rowVersion }),
    });
    expect(archivePoRes.status).toBe(200);

    // PO shows in Archive Center
    const archivePoListRes = await call(`/api/v1/system/archive?type=purchase_order&q=${po.orderNo}`, {
      headers: { Cookie: cookie },
    });
    expect(archivePoListRes.status).toBe(200);
    const archivePoList = (await archivePoListRes.json()) as {
      data: { items: Array<{ entityType: string; entityId: number; title: string }> };
    };
    expect(archivePoList.data.items).toContainEqual(
      expect.objectContaining({
        entityType: 'purchase_order',
        entityId: po.id,
        title: expect.stringContaining(po.orderNo),
      }),
    );

    // Normal list excludes archived PO
    const normalPoRes = await call(`/api/v1/purchase-orders?q=${po.orderNo}`, {
      headers: { Cookie: cookie },
    });
    const normalPo = (await normalPoRes.json()) as { data: { items: Array<{ id: number }> } };
    expect(normalPo.data.items.some((p) => p.id === po.id)).toBe(false);

    // List with includeArchived=true includes it
    const withArchivedPoRes = await call(`/api/v1/purchase-orders?includeArchived=true&q=${po.orderNo}`, {
      headers: { Cookie: cookie },
    });
    const withArchivedPo = (await withArchivedPoRes.json()) as { data: { items: Array<{ id: number; archived_at?: string | null }> } };
    const foundArchivedPo = withArchivedPo.data.items.find((p) => p.id === po.id);
    expect(foundArchivedPo).toBeDefined();
    expect(foundArchivedPo?.archived_at).toBeTruthy();

    // Restore PO
    const restorePoRes = await call(`/api/v1/purchase-orders/${po.id}/restore`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: po.rowVersion + 1, reason: '恢复测试采购单' }),
    });
    expect(restorePoRes.status).toBe(200);

    // Normal list includes restored PO
    const restoredPoRes = await call(`/api/v1/purchase-orders?q=${po.orderNo}`, {
      headers: { Cookie: cookie },
    });
    const restoredPo = (await restoredPoRes.json()) as { data: { items: Array<{ id: number; archived_at?: string | null }> } };
    const foundRestoredPo = restoredPo.data.items.find((p) => p.id === po.id);
    expect(foundRestoredPo).toBeDefined();
    expect(foundRestoredPo?.archived_at).toBeNull();
  });
});
