import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { inventoryBatchGroupListResponseSchema } from '@ruiding/shared';
import worker from '../../api/src/index';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const NOW = '2026-10-06T00:00:00.000Z';
const PRODUCT = 98601;
const VIEW_TOKEN = 'fake-inventory-groups-view';
const DENIED_TOKEN = 'fake-inventory-groups-denied';

async function call(query = '', token: string | undefined = VIEW_TOKEN, path = 'batch-groups') {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(
    `https://preview.crm.reading.trade/api/v1/inventory/${path}?${query}`,
    { headers: token ? { Cookie: `${SESSION_COOKIE_NAME}=${token}` } : {} },
  ), env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

async function groups(query: string) {
  const response = await call(query);
  expect(response.status).toBe(200);
  const body = await response.json() as { data: unknown };
  return inventoryBatchGroupListResponseSchema.parse(body.data);
}

beforeAll(async () => {
  for (const [id, token] of [[98601, VIEW_TOKEN], [98602, DENIED_TOKEN]] as const) {
    await env.DB.prepare(`
      INSERT INTO account (id, username, username_normalized, password_algorithm,
        password_iterations, password_salt, password_hash, display_name,
        password_changed_at, created_at, updated_at)
      VALUES (?, ?, ?, 'pbkdf2-sha256', 1000, 'fake-salt', 'fake-hash', '虚构分组测试员', ?, ?, ?)
    `).bind(id, token, token, NOW, NOW, NOW).run();
    await env.DB.prepare(`
      INSERT INTO session (account_id, token_hash, expires_at, absolute_expires_at, created_at, last_seen_at)
      VALUES (?, ?, '2026-12-31T00:00:00.000Z', '2026-12-31T00:00:00.000Z', ?, ?)
    `).bind(id, await sha256Hex(token), NOW, NOW).run();
  }
  await env.DB.prepare(`
    INSERT INTO account_permission (account_id, module, can_view, can_edit, can_archive,
      updated_at, updated_by_account_id) VALUES (98601, 'inventory', 1, 0, 0, ?, 98601)
  `).bind(NOW).run();
  for (const [id, brand, model] of [
    [PRODUCT, 'FAKE-A', 'GROUP-TEST-MODEL'],
    [PRODUCT + 1, 'FAKE-B', 'GROUP-TEST-MODEL'],
    [PRODUCT + 2, 'FAKE-C', 'GROUP-TEST-OTHER'],
  ] as const) {
    await env.DB.prepare(`
      INSERT INTO product (id, brand, brand_normalized, model, model_normalized,
        name, category, inventory_mode, unit, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, '虚构分组产品', '测试', 'batch', '盒', ?, ?)
    `).bind(id, brand, brand, model, model, NOW, NOW).run();
  }
  const statements = Array.from({ length: 205 }, (_, index) => env.DB.prepare(`
    INSERT INTO inventory_batch (id, batch_no, product_id, on_hand_quantity, allocated_quantity,
      inbound_cost_cents, custody_status, quality_status, inbound_date, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-10-06', ?, ?)
  `).bind(
    98601 + index, index === 204 ? 'FAKE-GROUP-TEST-100%_one' : `FAKE-GROUP-TEST-${index}`,
    PRODUCT, index === 0 ? 10 : 1, index === 0 ? 2 : 0, index === 0 ? 500 : 100,
    index === 204 ? 'supplier' : 'company', index === 204 ? 'repair' : 'qualified', NOW, NOW,
  ));
  for (const [id, productId] of [[98901, PRODUCT + 1], [98902, PRODUCT + 2]]) {
    statements.push(env.DB.prepare(`
      INSERT INTO inventory_batch (id, batch_no, product_id, on_hand_quantity, allocated_quantity, inbound_date, created_at, updated_at)
      VALUES (?, ?, ?, 7, 1, '2026-10-06', ?, ?)
    `).bind(id, `FAKE-GROUP-TEST-${id}`, productId, NOW, NOW));
  }
  await env.DB.batch(statements);
});

describe('数量批次台账按产品汇总', () => {
  it('产品分页返回全部 205 个批次，复用现有批次可用数量和成本，不受批次页上限截断', async () => {
    const result = await groups(`productId=${PRODUCT}&pageSize=1`);
    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);
    const group = result.items[0]!;
    expect(group.batches).toHaveLength(205);
    expect(group.onHandQuantity).toBe(214);
    expect(group.allocatedQuantity).toBe(2);
    expect(group.availableQuantity).toBe(212);
    expect(group.batches[0]?.inboundCostCents).toBe(500);
    expect(group.batches.at(-1)?.inboundCostCents).toBe(100);
    expect(group.productUnit).toBe('盒');
  });

  it('不同品牌同名型号保持独立，按产品分页且批次不重复、不跨页', async () => {
    const first = await groups('q=GROUP-TEST&page=1&pageSize=2');
    const second = await groups('q=GROUP-TEST&page=2&pageSize=2');
    expect(first.total).toBe(3);
    expect(second.total).toBe(3);
    expect(first.items.map((group) => group.productId)).toEqual([PRODUCT + 2, PRODUCT + 1]);
    expect(second.items.map((group) => group.productId)).toEqual([PRODUCT]);
    expect(first.items[1]?.model).toBe(second.items[0]?.model);
    expect(first.items[1]?.brand).not.toBe(second.items[0]?.brand);
    const allIds = [...first.items, ...second.items].flatMap((group) => group.batches.map((batch) => batch.id));
    expect(new Set(allIds).size).toBe(207);
  });

  it('品质、保管及可售筛选同时作用于汇总与明细，与原批次列表口径一致', async () => {
    const query = `productId=${PRODUCT}&custodyStatus=company&qualityStatus=qualified&sellableOnly=true`;
    const filtered = await groups(query);
    const group = filtered.items[0]!;
    expect(group.batches).toHaveLength(204);
    expect(group.onHandQuantity).toBe(213);
    expect(group.allocatedQuantity).toBe(2);
    expect(group.availableQuantity).toBe(211);
    const response = await call(`${query}&pageSize=200`, VIEW_TOKEN, 'batches');
    const oldList = await response.json() as { data: { total: number; items: { id: number }[] } };
    expect(oldList.data.total).toBe(204);
    expect(oldList.data.items.map((batch) => batch.id)).toEqual(group.batches.slice(0, 200).map((batch) => batch.id));
    expect((await groups(`productId=${PRODUCT}&custodyStatus=all`)).items[0]?.batches).toHaveLength(205);
  });

  it('批次搜索按字面匹配百分号和下划线，汇总只计入匹配批次', async () => {
    const result = await groups('q=' + encodeURIComponent('100%_one'));
    expect(result.total).toBe(1);
    expect(result.items[0]?.batches).toHaveLength(1);
    expect(result.items[0]?.onHandQuantity).toBe(1);
  });

  it('空结果与越界产品页返回空列表，并保留正确总数', async () => {
    expect(await groups('q=NO-SUCH-FAKE-GROUP')).toEqual({ items: [], total: 0 });
    expect(await groups(`productId=${PRODUCT}&page=2&pageSize=1`)).toEqual({ items: [], total: 1 });
  });

  it('复用服务端鉴权和查询校验，拒绝未登录、无权限和非法分页', async () => {
    expect((await call('', '')).status).toBe(401);
    expect((await call('', DENIED_TOKEN)).status).toBe(403);
    expect((await call('pageSize=201')).status).toBe(422);
    expect((await call('productId=invalid')).status).toBe(422);
  });
});
