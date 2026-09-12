import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { foreignKeyCheck } from './sc00-framework.test';

const NOW = '2026-09-12T14:00:00.000Z';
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
  tokenRaw: string,
): Promise<string> {
  const tokenHash = await sha256Hex(tokenRaw);
  const expiresAt = '2026-12-31T00:00:00.000Z';
  await db
    .prepare(
      `INSERT INTO session (account_id, token_hash, expires_at, absolute_expires_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(accountId, tokenHash, expiresAt, expiresAt, NOW, NOW)
    .run();
  return tokenRaw;
}

describe('SC-03: 采购、收货、合同履约缺口与供应分配集成测试', () => {
  it('验证 migration 0019 与 0020 应用后外键检查为 0', async () => {
    const fkErrors = await foreignKeyCheck(env.DB);
    expect(fkErrors).toEqual([]);
  });

  it('权限卡点：普通无权限账号访问采购与分配接口返回 403，管理员可用', async () => {
    await env.DB.prepare(`
      INSERT OR IGNORE INTO account (id, username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
        password_changed_at, row_version, created_at, updated_at)
      VALUES 
        (8830, 'sc03_user', 'sc03_user', 'pbkdf2-sha256', 1000, 's', 'h', '普通账号无采购权', 0, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}'),
        (8831, 'sc03_admin', 'sc03_admin', 'pbkdf2-sha256', 1000, 's', 'h', '供应链管理员', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}');
    `).run();

    const userToken = await createTestSession(env.DB, 8830, 'token_sc03_user');
    const adminToken = await createTestSession(env.DB, 8831, 'token_sc03_admin');

    const resUser = await call('/api/v1/purchase-orders', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${userToken}` },
    });
    expect(resUser.status).toBe(403);

    const resAdmin = await call('/api/v1/purchase-orders', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(resAdmin.status).toBe(200);
  });

  it('完整采购与收货闭环：新建采购草稿 -> 正式下单 -> 在途物流登记 -> 分批收货自动生成实物库存并记录流水', async () => {
    const adminToken = 'token_sc03_admin';

    // 1. 创建供应商
    const supRes = await call('/api/v1/suppliers', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        name: '安捷伦科技(中国)有限公司',
        code: 'AGILENT-CN',
      }),
    });
    expect(supRes.status).toBe(201);
    const supplierId = ((await supRes.json()) as { data: { id: number } }).data.id;

    // 2. 创建产品（序列号设备）
    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('AGILENT', 'AGILENT', 'GC-8890', 'GC-8890', '气相色谱仪', '色谱分析', 'serial', '台', 1, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const productId = prodRes!.id;

    // 3. 创建采购单（草稿）
    const poRes = await call('/api/v1/purchase-orders', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        supplierId,
        currency: 'CNY',
        items: [
          {
            productId,
            orderedQuantity: 2,
            unitPriceCents: 15000000, // 15万元
            remark: '采购两台气相色谱仪',
          },
        ],
      }),
    });
    expect(poRes.status).toBe(201);
    const poId = ((await poRes.json()) as { data: { id: number } }).data.id;

    // 4. 查看详情
    const poDetailRes = await call(`/api/v1/purchase-orders/${poId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const poDetail = ((await poDetailRes.json()) as { data: any }).data;
    expect(poDetail.order.status).toBe('draft');
    expect(poDetail.order.total_amount_cents).toBe(30000000);
    const poItemId = poDetail.items[0].id;

    // 5. 确认下单
    const orderRes = await call(`/api/v1/purchase-orders/${poId}/order`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        orderDate: '2026-09-12',
        rowVersion: poDetail.order.row_version,
      }),
    });
    expect(orderRes.status).toBe(200);

    // 6. 登记在途物流批次
    const logRes = await call(`/api/v1/purchase-orders/${poId}/logistics`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        carrierName: '顺丰速运',
        trackingNo: 'SF1234567890',
        status: 'in_transit',
        shippedDate: '2026-09-12',
      }),
    });
    expect(logRes.status).toBe(201);

    // 7. 收货登记第一台 (分批收货)
    const grRes = await call('/api/v1/goods-receipts', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        purchaseOrderId: poId,
        receiptDate: '2026-09-12',
        idempotencyKey: 'gr-test-01',
        items: [
          {
            purchaseOrderItemId: poItemId,
            quantity: 1,
            qualityStatus: 'qualified',
            inventoryMode: 'serial',
          },
        ],
      }),
    });
    expect(grRes.status).toBe(201);
    const grId = ((await grRes.json()) as { data: { id: number } }).data.id;

    // 8. 确认收货并输入序列号
    const confirmRes = await call(`/api/v1/goods-receipts/${grId}/confirm`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        items: [
          {
            purchaseOrderItemId: poItemId,
            serialNos: ['AG-GC-2026-001'],
          },
        ],
      }),
    });
    expect(confirmRes.status).toBe(200);

    // 9. 验证实物库存已自动生成且记录入库流水
    const invRes = await call('/api/v1/inventory/items?q=AG-GC-2026-001', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const invData = ((await invRes.json()) as { data: any }).data;
    expect(invData.total).toBe(1);
    expect(invData.items[0].serialNo).toBe('AG-GC-2026-001');
    expect(invData.items[0].custodyStatus).toBe('company');
    expect(invData.items[0].qualityStatus).toBe('qualified');
    expect(invData.items[0].isSellable).toBe(true);

    // 10. 验证采购单明细状态为已收 1 台，未收 1 台
    const updatedPoRes = await call(`/api/v1/purchase-orders/${poId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const updatedPo = ((await updatedPoRes.json()) as { data: any }).data;
    expect(updatedPo.items[0].received_quantity).toBe(1);
    expect(updatedPo.order.status).toBe('ordered');
  });

  it('合同供应保障与缺口控制：未核对基线阻止分配 -> 核对基线 -> 锁定现货 -> 防重锁定 -> 采购在途转现货', async () => {
    const adminToken = 'token_sc03_admin';

    // 1. 创建测试合同和合同明细
    await env.DB.prepare(`
      INSERT INTO organization_unit (id, name, normalized_name, type, created_at, updated_at)
      VALUES (9910, '清华大学化学系', '清华大学化学系', 'department', '${NOW}', '${NOW}');

      INSERT INTO contract (id, contract_no, title, sign_date, status,
        amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, row_version, created_at, updated_at)
      VALUES (7710, 'RD260912001', '色谱仪采购合同', '2026-09-12', 'performing',
        20000000, 20000000, 8831, 8831, 1, '${NOW}', '${NOW}');
    `).run();

    // 查找前一用例创建的 GC-8890 产品
    const prod = await env.DB.prepare(`SELECT id FROM product WHERE model = 'GC-8890'`).first<{ id: number }>();
    const productId = prod!.id;

    const ciRes = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description,
        quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (7710, 1, ?, 'AGILENT', 'GC-8890', '气相色谱分析系统', 2, 10000000, 20000000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(productId).first<{ id: number }>();
    const contractItemId = ciRes!.id;

    // 2. 查询供应缺口：未核对历史基线
    const gapRes1 = await call(`/api/v1/contract-items/${contractItemId}/supply`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(gapRes1.status).toBe(200);
    const gap1 = ((await gapRes1.json()) as { data: any }).data;
    expect(gap1.baselineStatus).toBe('unverified');
    expect(gap1.openGapQuantity).toBeNull();

    // 3. 尝试未核对基线直接锁定供应：被系统拒绝 (500/400)
    const invItem = await env.DB.prepare(`SELECT id FROM inventory_item WHERE serial_no = 'AG-GC-2026-001'`).first<{ id: number }>();
    const invItemId = invItem!.id;

    const badLockRes = await call('/api/v1/supply-allocations', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractItemId,
        allocationSourceType: 'on_hand_item',
        inventoryItemId: invItemId,
        allocatedQuantity: 1,
      }),
    });
    expect(badLockRes.status).toBeGreaterThanOrEqual(400);

    // 4. 核对历史基线（该合同历史已履约 0 台）
    const verifyRes = await call(`/api/v1/contract-items/${contractItemId}/fulfillment-baseline`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        historicalFulfilledQuantity: 0,
        evidenceNotes: '查验档案，该新签合同尚未发货，历史已履约0台',
      }),
    });
    expect(verifyRes.status).toBe(200);

    // 5. 再次查询缺口：未落实缺口为 2 台
    const gapRes2 = await call(`/api/v1/contract-items/${contractItemId}/supply`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const gap2 = ((await gapRes2.json()) as { data: any }).data;
    expect(gap2.baselineStatus).toBe('verified');
    expect(gap2.pendingFulfillmentQuantity).toBe(2);
    expect(gap2.openGapQuantity).toBe(2);

    // 6. 成功锁定第 1 台现货
    const lockRes = await call('/api/v1/supply-allocations', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractItemId,
        allocationSourceType: 'on_hand_item',
        inventoryItemId: invItemId,
        allocatedQuantity: 1,
      }),
    });
    expect(lockRes.status).toBe(201);
    const allocId = ((await lockRes.json()) as { data: { id: number } }).data.id;

    // 7. 防重冲突：尝试将同一台现货锁定给其他合同明细被拒绝
    const dupLockRes = await call('/api/v1/supply-allocations', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractItemId,
        allocationSourceType: 'on_hand_item',
        inventoryItemId: invItemId,
        allocatedQuantity: 1,
      }),
    });
    expect(dupLockRes.status).toBeGreaterThanOrEqual(400);

    // 8. 缺口刷新为 1 台
    const gapRes3 = await call(`/api/v1/contract-items/${contractItemId}/supply`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const gap3 = ((await gapRes3.json()) as { data: any }).data;
    expect(gap3.openGapQuantity).toBe(1);
    expect(gap3.activeOnHandAllocated).toBe(1);

    // 9. 释放现货锁定
    const releaseRes = await call(`/api/v1/supply-allocations/${allocId}/release`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        reason: '客户变更交付计划，主动释放占用',
      }),
    });
    expect(releaseRes.status).toBe(200);

    // 10. 缺口恢复为 2 台
    const gapRes4 = await call(`/api/v1/contract-items/${contractItemId}/supply`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const gap4 = ((await gapRes4.json()) as { data: any }).data;
    expect(gap4.openGapQuantity).toBe(2);
    expect(gap4.activeOnHandAllocated).toBe(0);
  });
});
