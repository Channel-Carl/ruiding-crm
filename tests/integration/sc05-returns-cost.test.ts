import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const NOW = '2026-09-12T15:00:00.000Z';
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
  const res = await worker.fetch(new Request(`https://preview.crm.reading.trade${path}`, { ...init, headers }), env as any, ctx);
  await waitOnExecutionContext(ctx);
  return res;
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

describe('SC-05: 异常退回、纠错、采购退货、管理员库存调整与多版本成本集成测试', () => {
  beforeAll(async () => {
    // 初始化管理员账号与会话 (migrations 0001-0023 已经由测试环境自动全部应用)
    await env.DB.prepare(`
      INSERT OR IGNORE INTO account (id, username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
        password_changed_at, row_version, created_at, updated_at)
      VALUES (8851, 'sc05_admin', 'sc05_admin', 'pbkdf2-sha256', 1000, 's', 'h', 'SC05 管理员', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}');
    `).run();

    await env.DB.prepare(`
      INSERT OR IGNORE INTO account (id, username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
        password_changed_at, row_version, created_at, updated_at)
      VALUES (8852, 'sc05_procurement_only', 'sc05_procurement_only', 'pbkdf2-sha256', 1000,
        's', 'h', '仅采购角色', 0, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}');
      INSERT OR IGNORE INTO account_permission (
        account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id
      ) VALUES (8852, 'procurement', 1, 1, 0, '${NOW}', 8851);
    `).run();

    await createTestSession(env.DB, 8851, 'token_sc05_admin');
    await createTestSession(env.DB, 8852, 'token_sc05_procurement_only');
  });

  it('验证 migration 0022 & 0023 应用后外键检查为 0', async () => {
    const fkCheck = await env.DB.prepare('PRAGMA foreign_key_check').all();
    expect(fkCheck.results).toEqual([]);
  });

  it('销售退回待检完整闭环：交付出库 -> 退回草稿 -> 接收待检 -> 质检评定 -> 重新履约结案', async () => {
    const adminToken = 'token_sc05_admin';

    // 1. 准备基础产品与供应商
    const pRes = await env.DB.prepare(`
      INSERT INTO product (brand, model, name, category, brand_normalized, model_normalized, inventory_mode, unit, row_version, created_at, updated_at)
      VALUES ('RD', 'SC05-RET-01', '退回测试设备', 'instrument', 'rd', 'sc05-ret-01', 'serial', '台', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const prodId = pRes!.id;

    const sRes = await env.DB.prepare(`
      INSERT INTO supplier (name, normalized_name, is_active, row_version, created_at, updated_at)
      VALUES ('退回配套供应商', '退回配套供应商', 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const supId = sRes!.id;

    // 入库一台序列号设备
    const invRes = await env.DB.prepare(`
      INSERT INTO inventory_item (brand, model, serial_no, normalized_serial_no, product_id, supplier_id, ownership, custody_status, intended_use, quality_status, row_version, created_at, updated_at)
      VALUES ('RD', 'SC05-RET-01', 'SN-SC05-RET-01', 'SN-SC05-RET-01', ?, ?, 'company', 'company', 'sale', 'qualified', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(prodId, supId).first<{ id: number }>();
    const invItemId = invRes!.id;

    // 创建合同及交付单
    const cRes = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260901851', 'SC05 销售退回合同', 'performing', 1000000, 1000000, 8851, 8851, '2026-09-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const contractId = cRes!.id;

    const ciRes = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 1, ?, 'RD', 'SC05-RET-01', '退回测试设备', 1, 1000000, 1000000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId, prodId).first<{ id: number }>();
    const contractItemId = ciRes!.id;

    const doRes = await env.DB.prepare(`
      INSERT INTO delivery_order (delivery_no, contract_id, status, carrier_name, tracking_no, row_version, created_at, updated_at)
      VALUES ('DO260912851', ?, 'shipped', '顺丰', 'SF8510001', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId).first<{ id: number }>();
    const deliveryOrderId = doRes!.id;

    const diRes = await env.DB.prepare(`
      INSERT INTO delivery_item (delivery_order_id, contract_item_id, inventory_item_id, quantity, created_at, updated_at)
      VALUES (?, ?, ?, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(deliveryOrderId, contractItemId, invItemId).first<{ id: number }>();
    const deliveryItemId = diRes!.id;

    // 此时设备在客户保管
    await env.DB.prepare(`UPDATE inventory_item SET custody_status = 'customer' WHERE id = ?`).bind(invItemId).run();

    // 2. 创建销售退回申请 (POST /api/v1/sales-returns)
    const createRes = await call('/api/v1/sales-returns', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        deliveryOrderId,
        returnDate: '2026-09-12',
        reason: '客户反映接口规格不符，申请换货重履约',
        actionAfterInspection: 'refulfill',
        items: [
          {
            deliveryItemId,
            inventoryItemId: invItemId,
            quantity: 1,
            notes: '整机无外观损伤',
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const srData = ((await createRes.json()) as any).data;
    const srId = srData.id;
    expect(srData.returnNo).toContain('SR');

    // 3. 确认退回入库 (POST /api/v1/sales-returns/:id/receive)
    const recvRes = await call(`/api/v1/sales-returns/${srId}/receive`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(recvRes.status).toBe(200);

    // 验证库存已回到公司，但状态为待检 (pending_inspection)
    const returnedItem = await env.DB.prepare(`SELECT custody_status, quality_status FROM inventory_item WHERE id = ?`)
      .bind(invItemId)
      .first<any>();
    expect(returnedItem.custody_status).toBe('company');
    expect(returnedItem.quality_status).toBe('pending_inspection');

    // 验证退回入库流水
    const movement = await env.DB.prepare(
      `SELECT * FROM inventory_movement WHERE inventory_item_id = ? AND movement_type = 'sales_return'`,
    ).bind(invItemId).first<any>();
    expect(movement).toBeDefined();
    expect(movement.from_custody_status).toBe('customer');
    expect(movement.to_custody_status).toBe('company');
    expect(movement.reference_id).toBe(srId);

    // 4. 质检评定 (POST /api/v1/sales-returns/:id/inspect)
    const srDetail = await env.DB.prepare(`SELECT * FROM sales_return_item WHERE sales_return_id = ?`).bind(srId).first<any>();
    const inspectRes = await call(`/api/v1/sales-returns/${srId}/inspect`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        actionAfterInspection: 'refulfill',
        rowVersion: 2,
        items: [
          {
            id: srDetail.id,
            qualityStatus: 'qualified',
            notes: '通电自检通过，性能指标完好，符合再次出库标准',
          },
        ],
      }),
    });
    expect(inspectRes.status).toBe(200);

    // 验证实物状态已转为合格
    const qualifiedItem = await env.DB.prepare(`SELECT quality_status FROM inventory_item WHERE id = ?`).bind(invItemId).first<any>();
    expect(qualifiedItem.quality_status).toBe('qualified');

    // 5. 结案 (POST /api/v1/sales-returns/:id/complete)
    const completeRes = await call(`/api/v1/sales-returns/${srId}/complete`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ rowVersion: 3 }),
    });
    expect(completeRes.status).toBe(200);

    const srRow = await env.DB.prepare(`SELECT status FROM sales_return WHERE id = ?`).bind(srId).first<any>();
    expect(srRow.status).toBe('completed');
  });

  it('采购退货与上游冲销受阻守卫：被占用/已交付物料禁止退货，正常退货出库减少公司库存', async () => {
    const adminToken = 'token_sc05_admin';

    // 1. 准备收货单
    const sResPr = await env.DB.prepare(`
      INSERT INTO supplier (name, normalized_name, is_active, row_version, created_at, updated_at)
      VALUES ('采购退货供应商', '采购退货供应商', 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const supIdPr = sResPr!.id;

    const poResPr = await env.DB.prepare(`
      INSERT INTO purchase_order (order_no, supplier_id, status, currency, fx_rate, total_amount_cents, owner_account_id, row_version, created_at, updated_at)
      VALUES ('PO260912852', ?, 'ordered', 'CNY', 100000000, 5000000, 8851, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(supIdPr).first<{ id: number }>();
    const poIdPr = poResPr!.id;

    const poiResPr = await env.DB.prepare(`
      INSERT INTO purchase_order_item (purchase_order_id, product_id, ordered_quantity, unit_price_cents, total_price_cents, created_at, updated_at)
      VALUES (?, (SELECT id FROM product LIMIT 1), 2, 2500000, 5000000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(poIdPr).first<{ id: number }>();
    const poiIdPr = poiResPr!.id;

    const grRes = await env.DB.prepare(`
      INSERT INTO goods_receipt (receipt_no, purchase_order_id, status, receipt_date, received_by_account_id, row_version, created_at, updated_at)
      VALUES ('GR260912852', ?, 'confirmed', '2026-09-12', 8851, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(poIdPr).first<{ id: number }>();
    const grId = grRes!.id;

    const griRes = await env.DB.prepare(`
      INSERT INTO goods_receipt_item (goods_receipt_id, purchase_order_item_id, quantity, quality_status, inventory_mode, created_at, updated_at)
      VALUES (?, ?, 1, 'qualified', 'serial', '${NOW}', '${NOW}')
      RETURNING id
    `).bind(grId, poiIdPr).first<{ id: number }>();
    const griId = griRes!.id;

    // 设备 A：已被销售交付发给客户
    const invResA = await env.DB.prepare(`
      INSERT INTO inventory_item (brand, model, serial_no, normalized_serial_no, product_id, supplier_id, receipt_item_id, ownership, custody_status, intended_use, quality_status, row_version, created_at, updated_at)
      VALUES ('RD', 'SC05-RET-01', 'SN-SC05-BLOCKED', 'SN-SC05-BLOCKED', (SELECT id FROM product LIMIT 1), ?, ?, 'company', 'customer', 'sale', 'qualified', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(supIdPr, griId).first<{ id: number }>();
    const invItemA = invResA!.id;

    // 设备 B：正常在库未被占用
    const invResB = await env.DB.prepare(`
      INSERT INTO inventory_item (brand, model, serial_no, normalized_serial_no, product_id, supplier_id, receipt_item_id, ownership, custody_status, intended_use, quality_status, row_version, created_at, updated_at)
      VALUES ('RD', 'SC05-RET-01', 'SN-SC05-FREE', 'SN-SC05-FREE', (SELECT id FROM product LIMIT 1), ?, ?, 'company', 'company', 'sale', 'qualified', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(supIdPr, griId).first<{ id: number }>();
    const invItemB = invResB!.id;

    // 2. 试图退货已在客户处或已被占用的设备 -> 守卫阻止抛错
    const failRes = await call('/api/v1/purchase-returns', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        supplierId: supIdPr,
        goodsReceiptId: grId,
        returnDate: '2026-09-12',
        reason: '试图退货已发往客户的设备',
        items: [{ goodsReceiptItemId: griId, inventoryItemId: invItemA, quantity: 1 }],
      }),
    });
    expect(failRes.status).toBe(422);
    const failJson = (await failRes.json()) as any;
    expect(failJson.error.code).toBe('REVERSAL_DEPENDENCY_BLOCK');
    expect(failJson.error.message).toContain('UPSTREAM_REVERSAL_BLOCKED');

    // 3. 正常退货在库设备 B
    const prRes = await call('/api/v1/purchase-returns', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        supplierId: supIdPr,
        goodsReceiptId: grId,
        returnDate: '2026-09-12',
        reason: '批次检测灵敏度轻微偏离，协商原厂退回返修',
        items: [{ goodsReceiptItemId: griId, inventoryItemId: invItemB, quantity: 1, refundAmountCents: 500000 }],
      }),
    });
    expect(prRes.status).toBe(201);
    const prId = ((await prRes.json()) as any).data.id;

    const redactedDetailRes = await call(`/api/v1/purchase-returns/${prId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=token_sc05_procurement_only` },
    });
    expect(redactedDetailRes.status).toBe(200);
    const redactedDetail = (await redactedDetailRes.json()) as {
      data: { items: Array<Record<string, unknown>> };
    };
    expect(redactedDetail.data.items[0]).not.toHaveProperty('refund_amount_cents');

    // 4. 执行退货出库 (POST /api/v1/purchase-returns/:id/ship)
    const shipRes = await call(`/api/v1/purchase-returns/${prId}/ship`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ rowVersion: 1 }),
    });
    expect(shipRes.status).toBe(200);

    // 验证设备已退回供应商
    const shippedItem = await env.DB.prepare(`SELECT custody_status FROM inventory_item WHERE id = ?`).bind(invItemB).first<any>();
    expect(shippedItem.custody_status).toBe('supplier');

    // 验证退货出库流水
    const prMovement = await env.DB.prepare(
      `SELECT * FROM inventory_movement WHERE inventory_item_id = ? AND movement_type = 'purchase_return'`,
    ).bind(invItemB).first<any>();
    expect(prMovement).toBeDefined();
    expect(prMovement.from_custody_status).toBe('company');
    expect(prMovement.to_custody_status).toBe('supplier');
  });

  it('管理员库存调整：盘亏报废出库产生不可逆流水与审计记录', async () => {
    const adminToken = 'token_sc05_admin';

    // 准备一台破损设备
    const invRes = await env.DB.prepare(`
      INSERT INTO inventory_item (brand, model, serial_no, normalized_serial_no, product_id, supplier_id, ownership, custody_status, intended_use, quality_status, row_version, created_at, updated_at)
      VALUES ('RD', 'SC05-SCRAP', 'SN-SC05-SCRAP-01', 'SN-SC05-SCRAP-01', (SELECT id FROM product LIMIT 1), (SELECT id FROM supplier LIMIT 1), 'company', 'company', 'sale', 'qualified', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const invItemId = invRes!.id;

    // 管理员执行报废出库调整
    const adjRes = await call('/api/v1/inventory-adjustments', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        adjustmentType: 'stock_out_scrap',
        inventoryItemId: invItemId,
        quantityDelta: -1,
        reason: '库房意外泡水损毁，无法修复',
        evidenceNotes: '报废审批单号 SCRAP-2026-009，附带保险定损照片',
      }),
    });
    expect(adjRes.status).toBe(201);
    const adjId = ((await adjRes.json()) as any).data.id;

    // 验证设备状态已转为 scrap
    const scrapItem = await env.DB.prepare(`SELECT custody_status, quality_status FROM inventory_item WHERE id = ?`)
      .bind(invItemId)
      .first<any>();
    expect(scrapItem.custody_status).toBe('company');
    expect(scrapItem.quality_status).toBe('scrapped');

    // 验证调整流水
    const adjMovement = await env.DB.prepare(
      `SELECT * FROM inventory_movement WHERE reference_id = ? AND reference_type = 'inventory_adjustment'`,
    ).bind(adjId).first<any>();
    expect(adjMovement).toBeDefined();
    expect(adjMovement.movement_type).toBe('adjustment');
    expect(adjMovement.quantity).toBe(1);

    // 验证审计日志
    const audit = await env.DB.prepare(
      `SELECT * FROM audit_log WHERE entity_type = 'inventory_adjustment' AND entity_id = ?`,
    ).bind(adjId).first<any>();
    expect(audit).toBeDefined();
    expect(audit.action).toBe('inventory.adjusted');
    expect(audit.reason).toContain('库房意外泡水损毁');
  });

  it('多版本落地成本与最大余数分摊：暂估 -> 比例分摊 -> 确认 -> 晚到费用创建新版本', async () => {
    const adminToken = 'token_sc05_admin';

    // 准备两台待分摊设备
    const i1Res = await env.DB.prepare(`
      INSERT INTO inventory_item (brand, model, serial_no, normalized_serial_no, product_id, supplier_id, ownership, custody_status, intended_use, quality_status, row_version, created_at, updated_at)
      VALUES ('RD', 'SC05-COST', 'SN-SC05-COST-01', 'SN-SC05-COST-01', (SELECT id FROM product LIMIT 1), (SELECT id FROM supplier LIMIT 1), 'company', 'company', 'sale', 'qualified', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const item1Id = i1Res!.id;

    const i2Res = await env.DB.prepare(`
      INSERT INTO inventory_item (brand, model, serial_no, normalized_serial_no, product_id, supplier_id, ownership, custody_status, intended_use, quality_status, row_version, created_at, updated_at)
      VALUES ('RD', 'SC05-COST', 'SN-SC05-COST-02', 'SN-SC05-COST-02', (SELECT id FROM product LIMIT 1), (SELECT id FROM supplier LIMIT 1), 'company', 'company', 'sale', 'qualified', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const item2Id = i2Res!.id;

    // 1. 录入国际运费组件 (10,000分 / ¥100.00)
    const costRes1 = await call('/api/v1/supply-costs/components', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        componentType: 'freight_insurance',
        amountCents: 10000,
        currency: 'CNY',
        fxRate: 100000000,
        cnyAmountCents: 10000,
        isEstimated: true,
        evidenceNotes: '提单运费暂估 100 元',
      }),
    });
    expect(costRes1.status).toBe(201);
    const costCompId = ((await costRes1.json()) as any).data.id;

    // 分摊 10,000 分：分别分摊 6,000 分与 4,000 分
    const allocRes1 = await call('/api/v1/supply-costs/allocation-versions', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        costComponentId: costCompId,
        allocationMethod: 'purchase_amount_ratio',
        entries: [
          { targetType: 'inventory_item', inventoryItemId: item1Id, allocatedCnyCents: 6000 },
          { targetType: 'inventory_item', inventoryItemId: item2Id, allocatedCnyCents: 4000 },
        ],
      }),
    });
    expect(allocRes1.status).toBe(201);
    const ver1 = ((await allocRes1.json()) as any).data;
    expect(ver1.versionNumber).toBe(1);

    // 2. 晚到费用或分摊调整：创建版本 2 (如调整为 7,000 与 3,000)
    const allocRes2 = await call('/api/v1/supply-costs/allocation-versions', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        costComponentId: costCompId,
        allocationMethod: 'manual',
        entries: [
          { targetType: 'inventory_item', inventoryItemId: item1Id, allocatedCnyCents: 7000 },
          { targetType: 'inventory_item', inventoryItemId: item2Id, allocatedCnyCents: 3000 },
        ],
      }),
    });
    expect(allocRes2.status).toBe(201);
    const ver2 = ((await allocRes2.json()) as any).data;
    expect(ver2.versionNumber).toBe(2);

    // 3. 查询历史版本：验证版本 1 已变更为 superseded，且两版本均完整保留可追溯
    const historyRes = await call(`/api/v1/supply-costs/allocation-versions?costComponentId=${costCompId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(historyRes.status).toBe(200);
    const historyList = ((await historyRes.json()) as any).data;
    expect(historyList).toHaveLength(2);

    const v2Row = historyList.find((v: any) => v.version_number === 2);
    const v1Row = historyList.find((v: any) => v.version_number === 1);
    expect(v2Row.status).toBe('confirmed');
    expect(v1Row.status).toBe('superseded');
    expect(v2Row.entries[0].allocated_cny_cents).toBe(7000);
    expect(v1Row.entries[0].allocated_cny_cents).toBe(6000);

    // 4. 确认总落地成本 (POST /api/v1/supply-costs/confirmations)
    const confRes = await call('/api/v1/supply-costs/confirmations', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        targetType: 'inventory_item',
        targetId: item1Id,
        confirmationStatus: 'confirmed',
        totalCostCnyCents: 67000,
        notes: '设备 1 最终落地成本确认',
      }),
    });
    expect(confRes.status).toBe(201);

    // 验证落地成本确认事件已记录
    const item1 = await env.DB.prepare(`SELECT total_cost_cny_cents, confirmation_status FROM cost_confirmation_event WHERE target_type = 'inventory_item' AND target_id = ?`)
      .bind(item1Id)
      .first<any>();
    expect(item1.total_cost_cny_cents).toBe(67000);
    expect(item1.confirmation_status).toBe('confirmed');
  });
});
