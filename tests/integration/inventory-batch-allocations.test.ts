import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { inventoryBatchDetailPublicSchema, type InventoryBatchDetailPublic } from '@ruiding/shared';
import worker from '../../api/src/index';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const NOW = '2026-09-30T00:00:00.000Z';
const BATCH_ID = 97601;
const VIEW_TOKEN = 'fake-batch-inventory-view';
const DENIED_TOKEN = 'fake-batch-no-permission';

async function call(id: number, token?: string) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://preview.crm.reading.trade/api/v1/inventory/batches/${id}`, {
      headers: token ? { Cookie: `${SESSION_COOKIE_NAME}=${token}` } : {},
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function detail(id = BATCH_ID): Promise<InventoryBatchDetailPublic> {
  const response = await call(id, VIEW_TOKEN);
  expect(response.status).toBe(200);
  const body = (await response.json()) as { data: InventoryBatchDetailPublic };
  return inventoryBatchDetailPublicSchema.parse(body.data);
}

beforeAll(async () => {
  for (const [id, token] of [[97601, VIEW_TOKEN], [97602, DENIED_TOKEN]] as const) {
    await env.DB.prepare(
      `INSERT INTO account (id, username, username_normalized, password_algorithm,
        password_iterations, password_salt, password_hash, display_name,
        password_changed_at, created_at, updated_at)
       VALUES (?, ?, ?, 'pbkdf2-sha256', 1000, 'fake-salt', 'fake-hash', '虚构库存测试员', ?, ?, ?)`,
    ).bind(id, token, token, NOW, NOW, NOW).run();
    await env.DB.prepare(
      `INSERT INTO session (account_id, token_hash, expires_at, absolute_expires_at, created_at, last_seen_at)
       VALUES (?, ?, '2026-12-31T00:00:00.000Z', '2026-12-31T00:00:00.000Z', ?, ?)`,
    ).bind(id, await sha256Hex(token), NOW, NOW).run();
  }
  await env.DB.prepare(
    `INSERT INTO account_permission (account_id, module, can_view, can_edit, can_archive,
      updated_at, updated_by_account_id) VALUES (97601, 'inventory', 1, 0, 0, ?, 97601)`,
  ).bind(NOW).run();
  await env.DB.prepare(
    `INSERT INTO product (id, brand, brand_normalized, model, model_normalized, name,
      category, inventory_mode, unit, created_at, updated_at)
     VALUES (97601, 'TEST', 'TEST', 'BATCH', 'BATCH', '虚构批次产品', '测试', 'batch', '台', ?, ?)`,
  ).bind(NOW, NOW).run();
  for (const id of [BATCH_ID, BATCH_ID + 1, BATCH_ID + 2]) {
    await env.DB.prepare(
      `INSERT INTO inventory_batch (id, batch_no, product_id, on_hand_quantity,
        allocated_quantity, inbound_date, created_at, updated_at) VALUES (?, ?, 97601, 20, ?, '2026-09-30', ?, ?)`,
    ).bind(id, `FAKE-BATCH-${id}`, id === BATCH_ID ? 9 : id === BATCH_ID + 1 ? 7 : 0, NOW, NOW).run();
  }
  for (const id of [97601, 97602]) {
    await env.DB.prepare(
      `INSERT INTO contract (id, contract_no, title, amount_cents, owner_account_id,
        created_by_account_id, created_at, updated_at)
       VALUES (?, ?, '同名虚构合同', 0, 97601, 97601, ?, ?)`,
    ).bind(id, `RD2609${id}`, NOW, NOW).run();
  }
  for (const [id, contractId, seqNo] of [[97601, 97601, 1], [97602, 97601, 2], [97603, 97602, 1]]) {
    await env.DB.prepare(
      `INSERT INTO contract_item (id, contract_id, seq_no, product_id, brand_snapshot,
        model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
       VALUES (?, ?, ?, 97601, 'TEST', 'BATCH', '虚构批次产品', 100, 0, 0, ?, ?)`,
    ).bind(id, contractId, seqNo, NOW, NOW).run();
  }
  for (const [id, itemId, batchId, quantity, status] of [
    [97601, 97601, BATCH_ID, 2, 'active'],
    [97602, 97602, BATCH_ID, 3, 'active'],
    [97603, 97603, BATCH_ID, 4, 'active'],
    [97604, 97601, BATCH_ID, 20, 'released'],
    [97605, 97601, BATCH_ID, 30, 'consumed'],
    [97606, 97601, BATCH_ID + 1, 7, 'active'],
  ]) {
    await env.DB.prepare(
      `INSERT INTO supply_allocation (id, contract_item_id, allocation_source_type,
        inventory_batch_id, allocated_quantity, status, created_at, updated_at)
       VALUES (?, ?, 'on_hand_batch', ?, ?, ?, ?, ?)`,
    ).bind(id, itemId, batchId, quantity, status, NOW, NOW).run();
  }
});

describe('数量批次的合同占用明细', () => {
  it('按合同 ID 合并多产品行，只包含此批次当前有效占用', async () => {
    const batch = await detail();
    expect(batch.contractAllocations).toEqual([
      { contractId: 97601, contractNo: 'RD260997601', contractTitle: '同名虚构合同', allocatedQuantity: 5 },
      { contractId: 97602, contractNo: 'RD260997602', contractTitle: '同名虚构合同', allocatedQuantity: 4 },
    ]);
    expect(batch.contractAllocations.reduce((sum, row) => sum + row.allocatedQuantity, 0)).toBe(batch.allocatedQuantity);
    expect(batch.availableQuantity).toBe(11);
    expect((await detail(BATCH_ID + 1)).contractAllocations[0].allocatedQuantity).toBe(7);
  });

  it('部分核销后使用分配行剩余数量，排除完全核销的历史数量', async () => {
    await env.DB.batch([
      env.DB.prepare('UPDATE supply_allocation SET allocated_quantity = 1 WHERE id = 97601'),
      env.DB.prepare('UPDATE inventory_batch SET on_hand_quantity = 19, allocated_quantity = 8 WHERE id = ?').bind(BATCH_ID),
    ]);
    const batch = await detail();
    expect(batch.contractAllocations.map((row) => row.allocatedQuantity)).toEqual([4, 4]);
    expect(batch.allocatedQuantity).toBe(8);
    expect(batch.availableQuantity).toBe(11);
  });

  it('无占用时返回真实空明细', async () => {
    expect((await detail(BATCH_ID + 2)).contractAllocations).toEqual([]);
  });

  it('不存在的批次返回 404', async () => {
    expect((await call(999999, VIEW_TOKEN)).status).toBe(404);
  });

  it('未登录时不能读取占用合同', async () => {
    expect((await call(BATCH_ID)).status).toBe(401);
  });

  it('没有库存查看权限时不能读取，库存只读权限可访问', async () => {
    expect((await call(BATCH_ID, DENIED_TOKEN)).status).toBe(403);
    expect((await call(BATCH_ID, VIEW_TOKEN)).status).toBe(200);
  });
});
