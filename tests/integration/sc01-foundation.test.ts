import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { foreignKeyCheck } from './sc00-framework.test';
import type { SupplierPublic, ProductPublic, ProductSupplierPublic } from '@ruiding/shared';

const NOW = '2026-09-12T12:00:00.000Z';
const origin = env.APP_ORIGIN ?? 'https://preview.crm.reading.trade';

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Origin')) {
    headers.set('Origin', origin);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://preview.crm.reading.trade${path}`, { ...init, headers }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function createTestSession(
  db: D1Database,
  accountId: number,
  tokenHash: string,
): Promise<string> {
  const expiresAt = '2026-12-31T00:00:00.000Z';
  await db
    .prepare(
      `INSERT INTO session (account_id, token_hash, expires_at, absolute_expires_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(accountId, tokenHash, expiresAt, expiresAt, NOW, NOW)
    .run();
  return tokenHash;
}

describe('SC-01: 基础主数据、产品配置、供应商、币种与权限集成测试', () => {
  it('验证 migration 0017 应用后外键一致性完整且为 0', async () => {
    const fkErrors = await foreignKeyCheck(env.DB);
    expect(fkErrors).toEqual([]);
  });

  it('验证普通账号默认无权限 (403)，管理员拥有全权限并支持授权矩阵', async () => {
    // 1. 创建普通账号 (id=8801) 和管理员 (id=8802)
    await env.DB.prepare(`
      INSERT INTO account (id, username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
        password_changed_at, row_version, created_at, updated_at)
      VALUES 
        (8801, 'sc01_user', 'sc01_user', 'pbkdf2-sha256', 1000, 's', 'h', '普通用户', 0, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}'),
        (8802, 'sc01_admin', 'sc01_admin', 'pbkdf2-sha256', 1000, 's', 'h', '管理员', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}')
    `).run();

    const userTokenHash = await sha256Hex('token-user');
    const adminTokenHash = await sha256Hex('token-admin');

    await createTestSession(env.DB, 8801, userTokenHash);
    await createTestSession(env.DB, 8802, adminTokenHash);

    const userCookie = `${SESSION_COOKIE_NAME}=token-user`;
    const adminCookie = `${SESSION_COOKIE_NAME}=token-admin`;

    // 2. 普通账号直调 GET /api/v1/suppliers -> 403 FORBIDDEN
    const resUser = await call('/api/v1/suppliers', {
      headers: {
        Cookie: userCookie,
      },
    });
    expect(resUser.status).toBe(403);

    // 3. 管理员调用 GET /api/v1/suppliers -> 200 OK
    const resAdmin = await call('/api/v1/suppliers', {
      headers: {
        Cookie: adminCookie,
      },
    });
    expect(resAdmin.status).toBe(200);
    const jsonAdmin = await resAdmin.json<{ data: { items: unknown[]; total: number } }>();
    expect(jsonAdmin.data).toBeDefined();
    expect(Array.isArray(jsonAdmin.data.items)).toBe(true);

    // 4. 为普通账号授予 procurement:view，但无 procurement:edit
    await env.DB.prepare(`
      INSERT INTO account_permission (account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id)
      VALUES (8801, 'procurement', 1, 0, 0, '${NOW}', 8802)
    `).run();

    // 普通账号现在可以 GET
    const resUserView = await call('/api/v1/suppliers', {
      headers: {
        Cookie: userCookie,
      },
    });
    expect(resUserView.status).toBe(200);

    // 但 POST 创建供应商仍被拒绝 403
    const resUserPost = await call('/api/v1/suppliers', {
      method: 'POST',
      headers: {
        Cookie: userCookie,
      },
      body: JSON.stringify({ name: '无权限供应商' }),
    });
    expect(resUserPost.status).toBe(403);
  });

  it('验证供应商 CRUD、同名去标点规范化唯一性校验与归档保护', async () => {
    const adminCookie = `${SESSION_COOKIE_NAME}=token-admin`;

    // 1. 管理员创建供应商
    const resCreate = await call('/api/v1/suppliers', {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        name: '牛津仪器科技（北京）有限公司',
        countryRegion: 'CN',
        contactName: '王经理',
        contactPhone: '13900001111',
        contactEmail: 'wang@oxford.example.com',
        defaultCurrency: 'CNY',
        remark: '主打原位测试探针系统',
      }),
    });
    expect(resCreate.status).toBe(201);
    const jsonCreate = await resCreate.json<{ data: SupplierPublic }>();
    const supplier1 = jsonCreate.data;
    expect(supplier1.id).toBeGreaterThan(0);
    expect(supplier1.normalizedName).toBe('牛津仪器科技北京有限公司');
    expect(supplier1.defaultCurrency).toBe('CNY');

    // 2. 尝试创建同名（即使包含标点空格全半角差异）-> 409 DUPLICATE_SUPPLIER
    const resDup = await call('/api/v1/suppliers', {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        name: '牛津仪器科技 (北京) 有限公司',
      }),
    });
    expect(resDup.status).toBe(409);

    // 3. 修改供应商
    const resPatch = await call(`/api/v1/suppliers/${supplier1.id}`, {
      method: 'PATCH',
      headers: {
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        defaultCurrency: 'USD',
        remark: '变更为美元外汇直采',
        rowVersion: supplier1.rowVersion,
      }),
    });
    expect(resPatch.status).toBe(200);
    const jsonPatch = await resPatch.json<{ data: SupplierPublic }>();
    expect(jsonPatch.data.defaultCurrency).toBe('USD');
    expect(jsonPatch.data.rowVersion).toBe(supplier1.rowVersion + 1);

    // 4. 归档供应商
    const resArchive = await call(`/api/v1/suppliers/${supplier1.id}/archive`, {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        rowVersion: jsonPatch.data.rowVersion,
      }),
    });
    expect(resArchive.status).toBe(200);

    // 归档后默认 list 过滤掉
    const resList = await call('/api/v1/suppliers', {
      headers: {
        Cookie: adminCookie,
      },
    });
    const jsonList = await resList.json<{ data: { items: SupplierPublic[] } }>();
    expect(jsonList.data.items.some((item) => item.id === supplier1.id)).toBe(false);
  });

  it('验证产品供应链属性配置、待配置筛选与供应商关联绑定', async () => {
    const adminCookie = `${SESSION_COOKIE_NAME}=token-admin`;

    // 1. 创建具备供应链属性的产品
    const resProd = await call('/api/v1/products', {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        brand: 'Rigaku',
        model: 'SmartLab-SE',
        name: '多功能X射线衍射仪',
        category: 'X射线衍射分析',
        inventoryMode: 'serial',
        unit: '台',
        createsCustomerAsset: true,
      }),
    });
    expect(resProd.status).toBe(201);
    const jsonProd = await resProd.json<{ data: ProductPublic }>();
    const prod = jsonProd.data;
    expect(prod.inventoryMode).toBe('serial');
    expect(prod.unit).toBe('台');
    expect(prod.createsCustomerAsset).toBe(true);

    // 2. 创建供应商
    const resSup = await call('/api/v1/suppliers', {
      method: 'POST',
      headers: {
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        name: '理学（东京）贸易代表处',
        countryRegion: 'JP',
        defaultCurrency: 'JPY',
      }),
    });
    const jsonSup = await resSup.json<{ data: SupplierPublic }>();
    const supplier = jsonSup.data;

    // 3. 绑定供应商与产品
    const resBind = await call(`/api/v1/products/${prod.id}/suppliers`, {
      method: 'PUT',
      headers: {
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        suppliers: [
          {
            supplierId: supplier.id,
            isDefault: true,
            supplierProductCode: 'RIGAKU-JP-XRD-01',
            remark: '日本工厂直供',
          },
        ],
      }),
    });
    expect(resBind.status).toBe(200);
    const jsonBind = await resBind.json<{ data: ProductSupplierPublic[] }>();
    expect(jsonBind.data).toHaveLength(1);
    expect(jsonBind.data[0].supplierId).toBe(supplier.id);
    expect(jsonBind.data[0].isDefault).toBe(true);

    // 4. 重复默认供应商应被拒绝
    const resMultiDefault = await call(`/api/v1/products/${prod.id}/suppliers`, {
      method: 'PUT',
      headers: {
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        suppliers: [
          { supplierId: supplier.id, isDefault: true },
          { supplierId: 9999, isDefault: true },
        ],
      }),
    });
    expect(resMultiDefault.status).toBe(422);

    // 5. 验证按未配置状态筛选
    const resUnconfig = await call('/api/v1/products?inventoryMode=unconfigured', {
      headers: {
        Cookie: adminCookie,
      },
    });
    expect(resUnconfig.status).toBe(200);
    const jsonUnconfig = await resUnconfig.json<{ data: { items: ProductPublic[] } }>();
    expect(jsonUnconfig.data.items.some((p) => p.id === prod.id)).toBe(false);
  });
});
