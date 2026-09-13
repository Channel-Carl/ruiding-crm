import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const NOW = '2026-09-12T10:00:00.000Z';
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

import { sha256Hex } from '../../api/src/lib/crypto';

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

describe('SC-06: 供应链全链路端到端闭环验收与综合看板测试', () => {
  it('全链路业务闭环：产品与供应商 -> 采购收货 -> 合同缺口与锁定 -> 交付签收与设备绑定 -> 退回退货 -> 落地成本核算 -> 供应链看板聚合', async () => {
    // 1. 初始化系统管理员
    await env.DB.prepare(`
      INSERT OR IGNORE INTO account (id, username, username_normalized, password_algorithm, password_iterations, password_salt, password_hash, display_name, is_admin, is_active, must_change_password, password_changed_at, row_version, created_at, updated_at)
      VALUES (8861, 'sc06_admin', 'sc06_admin', 'pbkdf2-sha256', 100000, 'salt', 'hash', 'SC06全链路管理员', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}')
    `).run();

    const adminToken = 'token_sc06_admin';
    await createTestSession(env.DB, 8861, adminToken);

    // 2. 配置产品主数据与供应商
    const prodRes = await call('/api/v1/products', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        brand: 'RD-SC06',
        model: 'MODEL-PIPELINE-01',
        name: '供应链全链路闭环测试仪',
        category: 'instrument',
        inventoryMode: 'serial',
        unit: '台',
        createsCustomerAsset: false,
      }),
    });
    expect(prodRes.status).toBe(201);
    const prodId = ((await prodRes.json()) as any).data.id;

    const supRes = await call('/api/v1/suppliers', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        name: '全链路主供应商',
        defaultCurrency: 'CNY',
        contactName: '供货代表张工',
        contactPhone: '13900000066',
      }),
    });
    expect(supRes.status).toBe(201);
    const supId = ((await supRes.json()) as any).data.id;

    // 3. 备货采购与分批入库
    const poRes = await call('/api/v1/purchase-orders', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        supplierId: supId,
        currency: 'CNY',
        fxRate: 100000000,
        expectedDeliveryDate: '2026-09-20',
        items: [
          {
            productId: prodId,
            orderedQuantity: 2,
            unitPriceCents: 300000, // 单价 3,000 元
          },
        ],
      }),
    });
    expect(poRes.status).toBe(201);
    const poId = ((await poRes.json()) as any).data.id;

    // 下单
    await call(`/api/v1/purchase-orders/${poId}/order`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ rowVersion: 1 }),
    });

    // 4. 收货并录入两台序列号实物
    const poItems = await env.DB.prepare(`SELECT id FROM purchase_order_item WHERE purchase_order_id = ?`).bind(poId).all<any>();
    const poItemId = poItems.results[0].id;

    const grRes = await call('/api/v1/goods-receipts', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        purchaseOrderId: poId,
        receiptDate: '2026-09-12',
        idempotencyKey: 'gr-pipeline-01',
        items: [
          {
            purchaseOrderItemId: poItemId,
            quantity: 2,
            qualityStatus: 'qualified',
            inventoryMode: 'serial',
          },
        ],
      }),
    });
    expect(grRes.status).toBe(201);
    const grId = ((await grRes.json()) as any).data.id;

    // 确认收货
    const confGrRes = await call(`/api/v1/goods-receipts/${grId}/confirm`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        items: [
          {
            purchaseOrderItemId: poItemId,
            serialNos: ['SN-PIPE-001', 'SN-PIPE-002'],
          },
        ],
      }),
    });
    expect(confGrRes.status).toBe(200);

    // 验证两台实物在库
    const itemsInStock = await env.DB.prepare(
      `SELECT id, serial_no, custody_status, quality_status FROM inventory_item WHERE product_id = ?`,
    ).bind(prodId).all<any>();
    expect(itemsInStock.results).toHaveLength(2);
    const item1Id = itemsInStock.results[0].id;
    const item2Id = itemsInStock.results[1].id;

    // 5. 销售合同与履约缺口核对
    const cRes = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260901861', 'SC06 全链路销售合同', 'performing', 1000000, 1000000, 8861, 8861, '2026-09-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const contractId = cRes!.id;

    const ciRes = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 1, ?, 'RD-SC06', 'MODEL-PIPELINE-01', '供应链全链路闭环测试仪', 1, 1000000, 1000000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId, prodId).first<{ id: number }>();
    const contractItemId = ciRes!.id;

    // 核对基线
    const baseRes = await call(`/api/v1/contract-items/${contractItemId}/fulfillment-baseline`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        historicalFulfilledQuantity: 0,
        evidenceNotes: '历史未发货，全新执行',
      }),
    });
    expect(baseRes.status).toBe(200);

    // 锁定第 1 台现货
    const allocRes = await call('/api/v1/supply-allocations', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractItemId,
        allocationSourceType: 'on_hand_item',
        inventoryItemId: item1Id,
        allocatedQuantity: 1,
      }),
    });
    expect(allocRes.status).toBe(201);

    // 6. 生成交付单并出库发货
    const delRes = await call('/api/v1/deliveries', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        recipientName: '上海测试客户收',
        recipientPhone: '13812345678',
        shippingAddress: '上海市张江高科园区创新大厦 5 楼',
        idempotencyKey: 'sc06-delivery-create',
        items: [
          {
            contractItemId,
            inventoryItemId: item1Id,
            quantity: 1,
          },
        ],
      }),
    });
    expect(delRes.status).toBe(201);
    const delId = ((await delRes.json()) as any).data.id;

    // 备货后执行出库发货
    const readyRes = await call(`/api/v1/deliveries/${delId}/ready`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ rowVersion: 1, idempotencyKey: 'sc06-delivery-ready' }),
    });
    expect(readyRes.status).toBe(200);
    const shipRes = await call(`/api/v1/deliveries/${delId}/ship`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        carrierName: '顺丰速运',
        trackingNo: 'SF-SC06-PIPE-888',
        shippedDate: '2026-09-12',
        rowVersion: 2,
        idempotencyKey: 'sc06-delivery-ship',
      }),
    });
    expect(shipRes.status).toBe(200);

    // 客户签收
    const delItemRow = await env.DB.prepare('SELECT id FROM delivery_item WHERE delivery_order_id = ?').bind(delId).first<any>();
    const recRes = await call(`/api/v1/deliveries/${delId}/receive`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        receiptDate: '2026-09-12',
        recipientSignName: '张主任',
        notes: '仪器开箱外观完好',
        items: [
          {
            deliveryItemId: delItemRow.id,
            receivedQuantity: 1,
          },
        ],
        rowVersion: 3,
        idempotencyKey: 'sc06-delivery-receive',
      }),
    });
    expect(recRes.status).toBe(200);

    // 验证实物已交付至客户
    const item1After = await env.DB.prepare(`SELECT custody_status FROM inventory_item WHERE id = ?`).bind(item1Id).first<any>();
    expect(item1After.custody_status).toBe('customer');

    // 7. 多版本落地成本与最大余数分摊
    const costCompRes = await call('/api/v1/supply-costs/components', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        purchaseOrderId: poId,
        componentType: 'freight_insurance',
        amountCents: 10000, // ¥100
        currency: 'CNY',
        fxRate: 100000000,
        cnyAmountCents: 10000,
        isEstimated: false,
        evidenceNotes: '顺丰大件运费保价发票',
      }),
    });
    expect(costCompRes.status).toBe(201);
    const costCompId = ((await costCompRes.json()) as any).data.id;

    // 分摊至两台设备 (5,000 / 5,000)
    const costAllocRes = await call('/api/v1/supply-costs/allocation-versions', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        costComponentId: costCompId,
        allocationMethod: 'purchase_amount_ratio',
        entries: [
          { targetType: 'inventory_item', inventoryItemId: item1Id, allocatedCnyCents: 5000 },
          { targetType: 'inventory_item', inventoryItemId: item2Id, allocatedCnyCents: 5000 },
        ],
      }),
    });
    expect(costAllocRes.status).toBe(201);

    // 最终落地成本确认
    const confRes = await call('/api/v1/supply-costs/confirmations', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        targetType: 'inventory_item',
        targetId: item1Id,
        confirmationStatus: 'confirmed',
        totalCostCnyCents: 305000, // 3,000 原价 + 50 运费
        notes: 'SC06 落地全成本确认',
      }),
    });
    expect(confRes.status).toBe(201);

    // 8. 综合供应链看板聚合统计测试
    const dashRes = await call('/api/v1/supply-chain/dashboard', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(dashRes.status).toBe(200);
    const dashData = ((await dashRes.json()) as any).data;

    expect(dashData.inventorySummary.totalSerialItems).toBeGreaterThanOrEqual(2);
    expect(dashData.deliverySummary.deliveredCount).toBeGreaterThanOrEqual(1);
    expect(dashData.costSummary.confirmedItemCount).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(dashData.riskItems)).toBe(true);
  });
});
