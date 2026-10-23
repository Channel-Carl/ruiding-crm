import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  addMonthsToBusinessDate,
  type MaintenanceFields,
  type MaintenancePlanPublic,
  type ProductMaintenanceItem,
} from '@ruiding/shared';
import worker from '../../api/src/index';
import { dispatchCronJobs } from '../../api/src/jobs/cron-dispatcher';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { AssetMaintenanceService } from '../../api/src/modules/asset/asset-maintenance.service';
import type { AccountRow } from '../../api/src/db/repositories/account.repository';
import { ProductMaintenanceRepository } from '../../api/src/db/repositories/product-maintenance.repository';
import { ProductMaintenanceService } from '../../api/src/modules/catalog/product-maintenance.service';

let cookie = '';
let adminId = 0;
let sequence = 0;
async function call(path: string, method = 'GET', body?: unknown, auth = cookie, db = env.DB) {
  const headers: Record<string, string> = {
    Origin: env.APP_ORIGIN,
    Cookie: auth,
    'Content-Type': 'application/json',
  };
  if (path === '/api/v1/setup/admin')
    headers['X-Bootstrap-Token'] = env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token';
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://localhost${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { ...env, DB: db },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}
const fields: MaintenanceFields = {
  title: '滤膜更换',
  kind: 'consumable',
  intervalMonths: 6,
  enabled: true,
  followupStatus: 'pending',
  followupNote: null,
  deferredUntil: null,
  opportunityId: null,
  serviceCaseId: null,
};
beforeAll(async () => {
  await call('/api/v1/setup/admin', 'POST', {
    username: 'maintenance-root',
    displayName: '维护管理员',
    password: 'LocalDevPassw0rd!',
  });
  const login = await call('/api/v1/auth/login', 'POST', {
    username: 'maintenance-root',
    password: 'LocalDevPassw0rd!',
  });
  cookie = `${SESSION_COOKIE_NAME}=${login.headers.get('set-cookie')?.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1]}`;
  adminId = (await env.DB.prepare(
    "SELECT id FROM account WHERE username='maintenance-root'",
  ).first<{ id: number }>())!.id;
});
async function asset(start: string | null = '2026-01-31', ownerId?: number, productId?: number) {
  const stamp = ++sequence;
  const orgResponse = await call('/api/v1/organization-units', 'POST', {
    type: 'university',
    name: `维护大学-${stamp}`,
  });
  const orgId = ((await orgResponse.json()) as { data: { id: number } }).data.id;
  let contractItemId: number | undefined;
  let contractId: number | undefined;
  if (ownerId) {
    const now = new Date().toISOString();
    contractId = (
      await env.DB.prepare(
        `INSERT INTO contract
      (contract_no,title,status,sign_date,amount_cents,actual_amount_cents,owner_account_id,created_by_account_id,created_at,updated_at)
      VALUES (?,?,'performing','2030-01-01',0,0,?,?,?,?)`,
      )
        .bind(`RD301031${String(stamp).padStart(3, '0')}`, '维护合同', ownerId, adminId, now, now)
        .run()
    ).meta.last_row_id;
    contractItemId = (
      await env.DB.prepare(
        `INSERT INTO contract_item
      (contract_id,seq_no,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at)
      VALUES (?,1,'维护品牌','M1','传感器',1,0,0,?,?)`,
      )
        .bind(contractId, now, now)
        .run()
    ).meta.last_row_id;
  }
  const response = await call('/api/v1/assets', 'POST', {
    sourceType: ownerId ? 'our_contract' : 'unknown',
    ...(productId ? { productId } : {}),
    ...(contractItemId ? { contractItemId } : {}),
    brand: `维护品牌-${stamp}`,
    model: 'M1',
    ownerOrganizationUnitId: orgId,
    installedOrganizationUnitId: orgId,
    warrantyStartDate: start,
    warrantyUntil: start ? addMonthsToBusinessDate(start, 24) : null,
    lifecycleStatus: 'active',
  });
  expect(response.status, await response.clone().text()).toBe(201);
  const data = ((await response.json()) as { data: { id: number; rowVersion: number } }).data;
  return { ...data, contractId };
}
async function plan(assetId: number, patch: Partial<MaintenanceFields> = {}) {
  const response = await call(`/api/v1/assets/${assetId}/maintenance-plans`, 'POST', {
    ...fields,
    ...patch,
  });
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { data: MaintenancePlanPublic }).data;
}
async function account(name: string, assetPermission: boolean, admin = false) {
  const response = await call('/api/v1/system/accounts', 'POST', {
    username: name,
    displayName: name,
    temporaryPassword: 'TempPassword12',
    isAdmin: admin,
  });
  expect(response.status).toBe(201);
  const id = ((await response.json()) as { data: { id: number } }).data.id;
  await env.DB.prepare(
    "INSERT INTO account_permission(account_id,module,can_view,can_edit,can_archive,updated_at,updated_by_account_id) VALUES (?,'asset',?,?,0,?,?)",
  )
    .bind(id, Number(assetPermission), Number(assetPermission), new Date().toISOString(), adminId)
    .run();
  return id;
}
async function loginUser(name: string) {
  const response = await call('/api/v1/auth/login', 'POST', {
    username: name,
    password: 'TempPassword12',
  });
  const userCookie = `${SESSION_COOKIE_NAME}=${response.headers.get('set-cookie')?.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1]}`;
  await call(
    '/api/v1/auth/change-password',
    'POST',
    { currentPassword: 'TempPassword12', newPassword: 'ChangedPass1234' },
    userCookie,
  );
  return userCookie;
}
async function cron(date: string, db = env.DB) {
  // Synthetic future schedules must not let the unrelated cleanup job expire test login sessions.
  await env.DB.prepare(
    "UPDATE session SET expires_at='2031-01-01T00:00:00.000Z',absolute_expires_at='2031-01-01T00:00:00.000Z'",
  ).run();
  await dispatchCronJobs({ ...env, DB: db }, Date.parse(`${date}T23:00:00Z`));
}

async function product(maintenanceItems?: ProductMaintenanceItem[]) {
  const payload = {
    ...(maintenanceItems ? { maintenanceItems } : {}),
    brand: `模板品牌-${++sequence}`,
    model: '标准传感器',
    name: '维护模板测试',
    category: '传感器',
    inventoryMode: 'serial',
    createsCustomerAsset: true,
  };
  let response = await call('/api/v1/products', 'POST', payload);
  if (response.status === 409) {
    const conflict = (await response.clone().json()) as {
      error: { code: string; fields: { reviewFingerprint: string } };
    };
    expect(conflict.error.code).toBe('DUPLICATE_PRODUCT');
    response = await call('/api/v1/products', 'POST', {
      ...payload,
      reviewFingerprint: conflict.error.fields.reviewFingerprint,
      reviewReason: '独立测试型号，需验证不同配置隔离',
    });
  }
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { data: { id: number } }).data.id;
}
async function config(productId: number, intervalMonths: number | null = 6, rowVersion = 0) {
  const response = await call(`/api/v1/products/${productId}/maintenance-config`, 'PUT', {
    rowVersion,
    items: [
      { title: '滤膜更换', kind: 'consumable', intervalMonths },
      { title: '定期校准', kind: 'calibration' },
    ],
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return response;
}
async function plans(assetId: number) {
  const response = await call(`/api/v1/asset-maintenance-plans?assetId=${assetId}`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { data: { items: MaintenancePlanPublic[] } }).data.items;
}

describe('product maintenance defaults and independent device snapshots', () => {
  it('creates products with optional maintenance in the same audited transaction and rolls back on failure', async () => {
    const id = await product([
      { title: '新建滤膜更换', kind: 'consumable', intervalMonths: 6, enabled: true },
      { title: '新建校准', kind: 'calibration', intervalMonths: null, enabled: true },
    ]);
    const configuration = await new ProductMaintenanceRepository(env.DB).find(id);
    expect(configuration).toMatchObject({
      rowVersion: 1,
      items: [
        { title: '新建滤膜更换', intervalMonths: 6 },
        { title: '新建校准', intervalMonths: null },
      ],
    });
    expect(
      (await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM audit_log WHERE entity_type='product' AND entity_id=? AND action IN ('product.create','product.maintenance_config')",
      )
        .bind(id)
        .first<{ n: number }>())!.n,
    ).toBe(2);
    const device = await asset(undefined, undefined, id);
    expect((await plans(device.id)).map((p) => p.title)).toEqual(['新建滤膜更换', '新建校准']);
    const emptyId = await product([]);
    expect(await new ProductMaintenanceRepository(env.DB).find(emptyId)).toMatchObject({
      rowVersion: 0,
      items: [],
    });
    const invalid = await call('/api/v1/products', 'POST', {
      brand: '无效配置',
      model: 'CREATE-INVALID',
      maintenanceItems: [{ title: '无效周期', kind: 'consumable', intervalMonths: 0 }],
    });
    expect(invalid.status).toBe(422);
    expect(
      await env.DB.prepare("SELECT id FROM product WHERE model='CREATE-INVALID'").first(),
    ).toBeNull();
    const failureDb = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: (statements: D1PreparedStatement[]) =>
        env.DB.batch([
          ...statements,
          env.DB.prepare(
            "INSERT INTO audit_log(action,entity_type,request_id,created_at) VALUES(NULL,'product','forced-atomic-create','2026-10-19T00:00:00Z')",
          ),
        ]),
    } as D1Database;
    const failure = await call(
      '/api/v1/products',
      'POST',
      {
        brand: '原子创建回滚',
        model: 'ATOMIC-ROLLBACK',
        name: '独立原子回滚验证',
        maintenanceItems: [{ title: '不应残留', kind: 'consumable', intervalMonths: 6 }],
      },
      cookie,
      failureDb,
    );
    expect(failure.status).toBe(409);
    expect(
      await env.DB.prepare("SELECT id FROM product WHERE model='ATOMIC-ROLLBACK'").first(),
    ).toBeNull();
    expect(
      await env.DB.prepare(
        "SELECT product_id FROM product_maintenance_config WHERE items_json LIKE '%不应残留%'",
      ).first(),
    ).toBeNull();
  });
  it('imports in contract generation and split transactions without disturbing generated IDs', async () => {
    const id = await product();
    await config(id);
    const reference = await asset();
    const organizationId = (await env.DB.prepare(
      'SELECT installed_organization_unit_id AS id FROM asset WHERE id=?',
    )
      .bind(reference.id)
      .first<{ id: number }>())!.id;
    const now = new Date().toISOString();
    const contractId = (
      await env.DB.prepare(
        `INSERT INTO contract(contract_no,title,status,sign_date,amount_cents,actual_amount_cents,owner_account_id,created_by_account_id,created_at,updated_at)
      VALUES (?,'型号带入合同','signed','2026-01-01',0,0,?,?,?,?)`,
      )
        .bind(`RD261019${String(++sequence).padStart(3, '0')}`, adminId, adminId, now, now)
        .run()
    ).meta.last_row_id;
    await env.DB.prepare(
      "INSERT INTO contract_party(contract_id,role,organization_unit_id,name_snapshot,created_at,updated_at) VALUES (?,'end_user',?,'维护测试最终用户',?,?)",
    )
      .bind(contractId, organizationId, now, now)
      .run();
    const itemId = (
      await env.DB.prepare(
        `INSERT INTO contract_item(contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at)
      VALUES (?,1,?,'明确关联品牌','标准型号','测试设备',3,0,0,?,?)`,
      )
        .bind(contractId, id, now, now)
        .run()
    ).meta.last_row_id;
    const generated = await call(`/api/v1/contract-items/${itemId}/generate-assets`, 'POST', {
      quantity: 3,
      mode: 'batch',
      confirmEndUserOrganizationId: organizationId,
    });
    expect(generated.status, await generated.clone().text()).toBe(201);
    const result = (await generated.json()) as {
      data: { createdIds: number[]; items: Array<{ id: number; rowVersion: number }> };
    };
    expect(result.data.createdIds).toHaveLength(1);
    const generatedAsset = result.data.items[0]!;
    expect(result.data.createdIds).toEqual([generatedAsset.id]);
    expect(await plans(generatedAsset.id)).toHaveLength(2);
    const split = await call(`/api/v1/assets/${generatedAsset.id}/split`, 'POST', {
      rowVersion: generatedAsset.rowVersion,
      quantities: [1, 1, 1],
      reason: '分别维护三台设备',
    });
    expect(split.status, await split.clone().text()).toBe(200);
    const splitResult = (await split.json()) as {
      data: { assetIds: number[]; items: Array<{ id: number; quantity: number }> };
    };
    expect(splitResult.data.assetIds).toEqual(splitResult.data.items.map((item) => item.id));
    expect(splitResult.data.items.reduce((sum, item) => sum + item.quantity, 0)).toBe(3);
    for (const assetId of splitResult.data.assetIds) expect(await plans(assetId)).toHaveLength(2);
  });
  it('allows empty config and periods, validates limits, versions and permissions', async () => {
    const id = await product();
    expect(
      (
        (await (await call(`/api/v1/products/${id}/maintenance-config`)).json()) as {
          data: { rowVersion: number; items: unknown[] };
        }
      ).data,
    ).toMatchObject({ rowVersion: 0, items: [] });
    await config(id, null);
    const path = `/api/v1/products/${id}/maintenance-config`;
    expect((await call(path, 'PUT', { rowVersion: 0, items: [] })).status).toBe(409);
    expect(
      (
        await call(path, 'PUT', {
          rowVersion: 1,
          items: [{ title: '坏周期', kind: 'consumable', intervalMonths: 0 }],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call(path, 'PUT', {
          rowVersion: 1,
          items: Array.from({ length: 21 }, (_, i) => ({ title: `项目${i}`, kind: 'consumable' })),
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call(path, 'PUT', {
          rowVersion: 1,
          items: [
            { title: '重复', kind: 'consumable' },
            { title: '重复', kind: 'consumable' },
          ],
        })
      ).status,
    ).toBe(422);
    await account('template-viewer', true);
    const viewer = await loginUser('template-viewer');
    expect((await call(path, 'PUT', { rowVersion: 1, items: [] }, viewer)).status).toBe(403);
    expect((await call(`${path}/apply`, 'POST', {}, viewer)).status).toBe(403);
    expect((await call(path, 'PUT', { rowVersion: 1, items: [] })).status).toBe(200);
    expect((await call(`/api/v1/products/99999999/maintenance-config`)).status).toBe(404);
  });

  it('automatically copies all items on creation, calculates individual month-end dates and leaves missing dates optional', async () => {
    const id = await product();
    await config(id, 1);
    const first = await asset('2026-01-31', undefined, id);
    const second = await asset('2026-03-31', undefined, id);
    const undated = await asset(null, undefined, id);
    const one = await plans(first.id);
    expect(one).toHaveLength(2);
    expect(one[0]).toMatchObject({
      sourceProductId: id,
      sourceConfigVersion: 1,
      nextDueDate: '2026-02-28',
      completedCycles: 0,
    });
    expect(one[1]).toMatchObject({ intervalMonths: null, nextDueDate: null });
    expect((await plans(second.id))[0]!.nextDueDate).toBe('2026-04-30');
    expect((await plans(undated.id)).every((p) => p.nextDueDate === null)).toBe(true);
    expect(
      (await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM audit_log WHERE action='asset.maintenance_import' AND entity_id=?",
      )
        .bind(first.id)
        .first<{ n: number }>())!.n,
    ).toBe(2);
  });

  it('imports only explicitly linked virgin stock and never overwrites active or archived history', async () => {
    const id = await product();
    const virgin = await asset(undefined, undefined, id);
    const customized = await asset(undefined, undefined, id);
    const p = await plan(customized.id, {
      intervalMonths: 9,
      followupStatus: 'contacted',
      followupNote: '客户自己的安排',
    });
    const archived = await asset(undefined, undefined, id);
    const old = await plan(archived.id);
    await call(`/api/v1/assets/${archived.id}/maintenance-plans/${old.id}/archive`, 'POST', {
      rowVersion: old.rowVersion,
    });
    const unlinked = await asset();
    await env.DB.prepare(
      'UPDATE asset SET brand=(SELECT brand FROM product WHERE id=?),model=(SELECT model FROM product WHERE id=?) WHERE id=?',
    )
      .bind(id, id, unlinked.id)
      .run();
    await config(id);
    const path = `/api/v1/products/${id}/maintenance-config/apply`;
    const imported = (await (await call(path, 'POST', {})).json()) as {
      data: { importedPlans: number };
    };
    expect(imported.data.importedPlans).toBe(2);
    expect(await plans(virgin.id)).toHaveLength(2);
    expect(await plans(customized.id)).toEqual([p]);
    expect(await plans(archived.id)).toHaveLength(0);
    expect(await plans(unlinked.id)).toHaveLength(0);
    expect(
      ((await (await call(path, 'POST', {})).json()) as { data: { importedPlans: number } }).data
        .importedPlans,
    ).toBe(0);
    expect(
      (await env.DB.prepare('SELECT COUNT(*) AS n FROM asset_maintenance_plan WHERE asset_id=?')
        .bind(archived.id)
        .first<{ n: number }>())!.n,
    ).toBe(1);
  });

  it('keeps device changes, follow-up and completed rounds when model defaults change', async () => {
    const id = await product();
    await config(id);
    const a = await asset('2020-01-31', undefined, id);
    const p = (await plans(a.id))[0]!;
    const edited = await call(`/api/v1/assets/${a.id}/maintenance-plans/${p.id}`, 'PUT', {
      ...fields,
      intervalMonths: 9,
      followupStatus: 'contacted',
      followupNote: '已联系',
      rowVersion: p.rowVersion,
    });
    expect(edited.status).toBe(200);
    const changed = ((await edited.json()) as { data: MaintenancePlanPublic }).data;
    const completed = await call(
      `/api/v1/assets/${a.id}/maintenance-plans/${p.id}/complete`,
      'POST',
      { rowVersion: changed.rowVersion, completedDate: '2020-10-31' },
    );
    expect(completed.status).toBe(200);
    const after = await plans(a.id);
    expect(after[0]).toMatchObject({
      intervalMonths: 9,
      completedCycles: 1,
      lastCompletedDate: '2020-10-31',
      nextDueDate: '2021-07-31',
    });
    await config(id, 12, 1);
    await call(`/api/v1/products/${id}/maintenance-config/apply`, 'POST', {});
    expect(await plans(a.id)).toEqual(after);
    const b = await asset('2026-01-31', undefined, id);
    expect((await plans(b.id))[0]).toMatchObject({
      intervalMonths: 12,
      sourceConfigVersion: 2,
      nextDueDate: '2027-01-31',
    });
    const current = await new ProductMaintenanceRepository(env.DB).find(id);
    expect(current.items[0]!.intervalMonths).toBe(12);
  });

  it('rechecks eligibility inside the batch and rolls back generated plans if audit fails', async () => {
    const id = await product();
    const a = await asset(undefined, undefined, id);
    await config(id);
    const source = {
      accountId: adminId,
      createdAt: new Date().toISOString(),
      requestId: 'template-atomic',
      ipHash: null,
    };
    const statements = new ProductMaintenanceRepository(env.DB).initializeStatements(
      { sql: 'a.id=?', params: [a.id] },
      source,
    );
    const own = await plan(a.id);
    await env.DB.batch(statements);
    expect(await plans(a.id)).toEqual([own]);
    const b = await asset();
    await env.DB.prepare('UPDATE asset SET product_id=? WHERE id=?').bind(id, b.id).run();
    const broken = new ProductMaintenanceRepository(env.DB).initializeStatements(
      { sql: 'a.id=?', params: [b.id] },
      { ...source, accountId: 999999999 },
    );
    await expect(env.DB.batch(broken)).rejects.toThrow();
    expect(await plans(b.id)).toHaveLength(0);
    expect(
      (await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM audit_log WHERE request_id='template-atomic'",
      ).first<{ n: number }>())!.n,
    ).toBe(0);
  });

  it('paginates stock import and scheduled initialization remains idempotent', async () => {
    const id = await product();
    const seed = await asset(undefined, undefined, id);
    for (let i = 0; i < 101; i++) {
      await env.DB.prepare(
        `INSERT INTO asset(source_type,product_id,brand,brand_normalized,model,model_normalized,owner_organization_unit_id,installed_organization_unit_id,created_at,updated_at)
        SELECT source_type,product_id,brand,brand_normalized,model,model_normalized,owner_organization_unit_id,installed_organization_unit_id,created_at,updated_at FROM asset WHERE id=?`,
      )
        .bind(seed.id)
        .run();
    }
    await config(id, null);
    const source = {
      accountId: adminId,
      createdAt: new Date().toISOString(),
      requestId: 'template-pages',
      ipHash: null,
    };
    const service = new ProductMaintenanceService(env.DB);
    const first = await service.applyBatch(source, 0, id);
    expect(first).toMatchObject({ importedPlans: 200, hasMore: true });
    const second = await service.applyBatch(source, first.afterAssetId, id);
    expect(second).toMatchObject({ importedPlans: 4, hasMore: false });
    const extra = await asset();
    await env.DB.prepare('UPDATE asset SET product_id=? WHERE id=?').bind(id, extra.id).run();
    await cron('2030-10-21');
    expect(await plans(extra.id)).toHaveLength(2);
    await cron('2030-10-22');
    expect(await plans(extra.id)).toHaveLength(2);
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toHaveLength(0);
  });
});

describe('optional per-device maintenance', () => {
  it('does not require plans or dates and supports independent projects with pagination', async () => {
    const a = await asset(null);
    expect((await call(`/api/v1/assets/${a.id}`)).status).toBe(200);
    const optional = await call(`/api/v1/assets/${a.id}/maintenance-plans`, 'POST', {
      title: '滤膜更换',
      kind: 'consumable',
    });
    expect(optional.status).toBe(201);
    const p = ((await optional.json()) as { data: MaintenancePlanPublic }).data;
    expect(p.nextDueDate).toBeNull();
    expect(p.scheduleStatus).toBe('unconfigured');
    await plan(a.id, { kind: 'calibration', title: '年度校准', intervalMonths: 12 });
    const response = await call(
      `/api/v1/asset-maintenance-plans?assetId=${a.id}&page=2&pageSize=1`,
    );
    const list = (
      (await response.json()) as { data: { total: number; items: MaintenancePlanPublic[] } }
    ).data;
    expect(list.total).toBe(2);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]!.title).toBe('年度校准');
  });

  it('derives dates from warranty start, rejects invalid input and protects versions and audit atomically', async () => {
    const a = await asset();
    const p = await plan(a.id, { intervalMonths: 1 });
    expect(p.nextDueDate).toBe('2026-02-28');
    const invalid = await call(`/api/v1/assets/${a.id}/maintenance-plans`, 'POST', {
      ...fields,
      intervalMonths: 0,
    });
    expect(invalid.status).toBe(422);
    const update = await call(`/api/v1/assets/${a.id}/maintenance-plans/${p.id}`, 'PUT', {
      ...fields,
      intervalMonths: 1,
      rowVersion: p.rowVersion,
      followupStatus: 'contacted',
    });
    expect(update.status).toBe(200);
    const stale = await call(`/api/v1/assets/${a.id}/maintenance-plans/${p.id}`, 'PUT', {
      ...fields,
      rowVersion: p.rowVersion,
    });
    expect(stale.status).toBe(409);
    const before = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'asset.maintenance_%' AND entity_id=?",
    )
      .bind(a.id)
      .first<{ n: number }>();
    expect(before!.n).toBe(2);
    await call(`/api/v1/assets/${a.id}`, 'PATCH', {
      warrantyStartDate: '2026-02-15',
      rowVersion: a.rowVersion,
    });
    const list = (
      (await (await call(`/api/v1/asset-maintenance-plans?assetId=${a.id}`)).json()) as {
        data: { items: MaintenancePlanPublic[] };
      }
    ).data;
    expect(list.items[0]!.nextDueDate).toBe('2026-03-15');
  });

  it('advances only on explicit completion and rejects replay without double advancement', async () => {
    const a = await asset();
    const p = await plan(a.id, { intervalMonths: 1 });
    const response = await call(
      `/api/v1/assets/${a.id}/maintenance-plans/${p.id}/complete`,
      'POST',
      {
        rowVersion: p.rowVersion,
        completedDate: '2026-02-28',
        note: '更换完毕',
      },
    );
    expect(response.status, await response.clone().text()).toBe(200);
    const next = ((await response.json()) as { data: MaintenancePlanPublic }).data;
    expect(next.completedCycles).toBe(1);
    expect(next.nextDueDate).toBe('2026-03-31');
    expect(
      (
        await call(`/api/v1/assets/${a.id}/maintenance-plans/${p.id}/complete`, 'POST', {
          rowVersion: p.rowVersion,
          completedDate: '2026-02-28',
        })
      ).status,
    ).toBe(409);
    const wrongAsset = await asset();
    expect(
      (
        await call(`/api/v1/assets/${wrongAsset.id}/maintenance-plans/${p.id}/complete`, 'POST', {
          rowVersion: next.rowVersion,
          completedDate: '2026-03-31',
        })
      ).status,
    ).toBe(404);
  });

  it('requires module permissions and rejects links to missing or unrelated records', async () => {
    const a = await asset();
    const p = await plan(a.id);
    await account('maintenance-no-access', false);
    const userCookie = await loginUser('maintenance-no-access');
    expect(
      (await call('/api/v1/asset-maintenance-plans', 'GET', undefined, userCookie)).status,
    ).toBe(403);
    expect(
      (await call(`/api/v1/assets/${a.id}/maintenance-plans`, 'POST', fields, userCookie)).status,
    ).toBe(403);
    expect(
      (
        await call(`/api/v1/assets/${a.id}/maintenance-plans/${p.id}`, 'PUT', {
          ...fields,
          rowVersion: p.rowVersion,
          opportunityId: 999999,
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call(`/api/v1/assets/${a.id}/maintenance-plans/${p.id}`, 'PUT', {
          ...fields,
          rowVersion: p.rowVersion,
          serviceCaseId: 999999,
        })
      ).status,
    ).toBe(422);
  });

  it('notifies owner and administrators once per round, preserves read state, pauses and reconciles changes', async () => {
    const owner = await account('maintenance-owner', true);
    const admin = await account('maintenance-second-admin', true, true);
    const other = await account('maintenance-other', true);
    const a = await asset('2030-01-31', owner);
    const p = await plan(a.id, { intervalMonths: 1 });
    const queries: string[] = [];
    const measuredDb = {
      prepare(sql: string) {
        queries.push(sql);
        return env.DB.prepare(sql);
      },
      batch: (statements: D1PreparedStatement[]) => env.DB.batch(statements),
    } as D1Database;
    await cron('2030-01-28', measuredDb); // Beijing Jan 29: exactly 30 days before Feb 28.
    // Plan reconciliation batches all recipients; it must not fetch the same plan per notice.
    expect(queries.filter((sql) => sql.includes('WHERE p.id = ?'))).toHaveLength(0);
    expect(queries.filter((sql) => sql.includes('WHERE p.id IN'))).toHaveLength(1);
    expect(
      queries.filter((sql) => sql.startsWith('SELECT kind FROM asset_maintenance_plan')),
    ).toHaveLength(0);
    const notices = await env.DB.prepare(
      "SELECT * FROM notification WHERE type='maintenance_due' AND entity_id=?",
    )
      .bind(a.id)
      .all<{
        id: number;
        recipient_account_id: number;
        read_at: string | null;
        resolved_at: string | null;
      }>();
    expect(notices.results.map((n) => n.recipient_account_id).sort()).toEqual(
      [adminId, owner, admin].sort(),
    );
    expect(notices.results.some((n) => n.recipient_account_id === other)).toBe(false);
    const ownerNotice = notices.results.find((n) => n.recipient_account_id === owner)!;
    const ownerCookie = await loginUser('maintenance-owner');
    expect(
      (await call(`/api/v1/notifications/${ownerNotice.id}/read`, 'POST', {}, ownerCookie)).status,
    ).toBe(200);
    await cron('2030-01-29');
    expect(
      (await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM notification WHERE type='maintenance_due' AND entity_id=?",
      )
        .bind(a.id)
        .first<{ n: number }>())!.n,
    ).toBe(3);
    expect(
      (await env.DB.prepare('SELECT completed_cycles AS n FROM asset_maintenance_plan WHERE id=?')
        .bind(p.id)
        .first<{ n: number }>())!.n,
    ).toBe(0);
    const pause = await call(`/api/v1/assets/${a.id}/maintenance-plans/${p.id}`, 'PUT', {
      ...fields,
      intervalMonths: 1,
      rowVersion: p.rowVersion,
      followupStatus: 'deferred',
    });
    expect(pause.status).toBe(200);
    await cron('2030-01-30');
    expect(
      (await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM notification WHERE type='maintenance_due' AND entity_id=? AND resolved_at IS NULL",
      )
        .bind(a.id)
        .first<{ n: number }>())!.n,
    ).toBe(0);
    const paused = ((await pause.json()) as { data: MaintenancePlanPublic }).data;
    await call(`/api/v1/assets/${a.id}/maintenance-plans/${p.id}`, 'PUT', {
      ...fields,
      intervalMonths: 1,
      rowVersion: paused.rowVersion,
    });
    await cron('2030-01-31');
    const resumed = await env.DB.prepare('SELECT read_at,resolved_at FROM notification WHERE id=?')
      .bind(ownerNotice.id)
      .first<{ read_at: string | null; resolved_at: string | null }>();
    expect(resumed!.resolved_at).toBeNull();
    expect(resumed!.read_at).not.toBeNull();
    await env.DB.prepare(
      "UPDATE account_permission SET can_view=0,can_edit=0 WHERE account_id=? AND module='asset'",
    )
      .bind(owner)
      .run();
    const hidden = await call(
      '/api/v1/notifications?type=maintenance_due',
      'GET',
      undefined,
      ownerCookie,
    );
    expect(((await hidden.json()) as { data: { total: number } }).data.total).toBe(0);
    await cron('2030-02-01');
    expect(
      (await env.DB.prepare('SELECT resolved_at FROM notification WHERE id=?')
        .bind(ownerNotice.id)
        .first<{ resolved_at: string | null }>())!.resolved_at,
    ).not.toBeNull();
    await env.DB.prepare(
      "UPDATE asset SET lifecycle_status='retired',row_version=row_version+1 WHERE id=?",
    )
      .bind(a.id)
      .run();
    await cron('2030-02-02');
    expect(
      (await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM notification WHERE type='maintenance_due' AND entity_id=? AND resolved_at IS NULL",
      )
        .bind(a.id)
        .first<{ n: number }>())!.n,
    ).toBe(0);
  });

  it('rolls back both update and audit when the parent changes before the batch', async () => {
    const a = await asset();
    const p = await plan(a.id);
    let hooked = false;
    const raceDb = {
      prepare: (sql: string) => env.DB.prepare(sql),
      batch: async (statements: D1PreparedStatement[]) => {
        if (!hooked) {
          hooked = true;
          await env.DB.prepare('UPDATE asset SET row_version=row_version+1 WHERE id=?')
            .bind(a.id)
            .run();
        }
        return env.DB.batch(statements);
      },
    } as unknown as D1Database;
    const actor = (await env.DB.prepare('SELECT * FROM account WHERE id=?')
      .bind(adminId)
      .first<AccountRow>())!;
    await expect(
      new AssetMaintenanceService(raceDb).update({
        actor,
        id: p.id,
        assetId: a.id,
        rowVersion: p.rowVersion,
        fields: { ...fields, title: '不应保存' },
        now: new Date().toISOString(),
        requestId: 'maintenance-race',
        ipHash: null,
      }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect(
      (await env.DB.prepare('SELECT title,row_version FROM asset_maintenance_plan WHERE id=?')
        .bind(p.id)
        .first<{ title: string; row_version: number }>())!,
    ).toMatchObject({ title: fields.title, row_version: p.rowVersion });
    expect(
      (await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM audit_log WHERE request_id='maintenance-race'",
      ).first<{ n: number }>())!.n,
    ).toBe(0);
  });

  it('archives plans without deleting evidence and checks FK integrity', async () => {
    const a = await asset();
    const p = await plan(a.id);
    expect(
      (
        await call(`/api/v1/assets/${a.id}/maintenance-plans/${p.id}/archive`, 'POST', {
          rowVersion: p.rowVersion,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call(`/api/v1/assets/${a.id}/maintenance-plans/${p.id}`, 'PUT', {
          ...fields,
          rowVersion: p.rowVersion + 1,
        })
      ).status,
    ).toBe(404);
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toHaveLength(0);
  });
});
