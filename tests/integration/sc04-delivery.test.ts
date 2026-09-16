import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { foreignKeyCheck } from './sc00-framework.test';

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

describe('SC-04: 交付履约、设备绑定、发货冲销与旧发货切换集成测试', () => {
  it('验证 migration 0021 应用后外键检查为 0', async () => {
    const fkErrors = await foreignKeyCheck(env.DB);
    expect(fkErrors).toEqual([]);
  });

  it('旧发货历史迁移对账：contract_shipment 一对一映射至 delivery_order', async () => {
    const legacyCount = await env.DB.prepare(`SELECT COUNT(*) AS c FROM contract_shipment`).first<{ c: number }>();
    const migratedCount = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM delivery_order WHERE legacy_shipment_id IS NOT NULL`,
    ).first<{ c: number }>();

    expect(migratedCount?.c).toBe(legacyCount?.c);
  });

  it('权限卡点：普通账号无 delivery 权限返回 403，管理员可用', async () => {
    await env.DB.prepare(`
      INSERT OR IGNORE INTO account (id, username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
        password_changed_at, row_version, created_at, updated_at)
      VALUES 
        (8840, 'sc04_user', 'sc04_user', 'pbkdf2-sha256', 1000, 's', 'h', '普通账号无交付权', 0, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}'),
        (8841, 'sc04_admin', 'sc04_admin', 'pbkdf2-sha256', 1000, 's', 'h', '交付管理员', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}');
    `).run();

    const userToken = await createTestSession(env.DB, 8840, 'token_sc04_user');
    const adminToken = await createTestSession(env.DB, 8841, 'token_sc04_admin');

    const resUser = await call('/api/v1/deliveries', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${userToken}` },
    });
    expect(resUser.status).toBe(403);

    const resAdmin = await call('/api/v1/deliveries', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(resAdmin.status).toBe(200);
  });

  it('旧发货写入口废除：PUT /contracts/:id/shipments 返回明确的已停用错误 (409)', async () => {
    const token = await createTestSession(env.DB, 8841, 'token_sc04_admin_legacy');
    const res = await call('/api/v1/contracts/1/shipments', {
      method: 'PUT',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${token}`,
      },
      body: JSON.stringify({
        items: [{ trackingNo: 'SF123', shippedAt: '2026-09-12' }],
        rowVersion: 1,
      }),
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('DELIVERY_DISPATCH_CONFLICT');
    expect(body.error.message).toContain('请使用统一发货记录入口');
  });

  it('交付出库完整闭环：建交付单 -> 确认发货(扣库存/写流水/绑设备) -> 客户签收 -> 验收更新', async () => {
    const adminToken = 'token_sc04_admin';

    // 1. 创建供应商
    const supRes = await call('/api/v1/suppliers', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        name: 'SC04 仪器供货商',
      }),
    });
    expect(supRes.status).toBe(201);
    const supplierId = ((await supRes.json()) as { data: { id: number } }).data.id;

    // 2. 准备产品（序列号设备）
    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('RD', 'RD', 'SC04-CHROM', 'SC04-CHROM', '智能色谱仪', 'chromatograph', 'serial', '台', 1, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const productId = prodRes!.id;

    // 采购入库一台现货序列号设备
    const invRes = await env.DB.prepare(`
      INSERT INTO inventory_item (brand, model, serial_no, normalized_serial_no, product_id, supplier_id, ownership, custody_status, intended_use, quality_status, inbound_date, row_version, created_at, updated_at)
      VALUES ('RD', 'SC04-CHROM', 'SN-SC04-001', 'SN-SC04-001', ?, ?, 'company', 'company', 'sale', 'qualified', '2026-01-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(productId, supplierId).first<{ id: number }>();
    const invItemId = invRes!.id;

    // 3. 准备关联合同及明细和占位设备
    const cRes = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260901841', 'SC04 交付测试合同', 'performing', 5000000, 5000000, 8841, 8841, '2026-09-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const contractId = cRes!.id;

    const ciRes = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 1, ?, 'RD', 'SC04-CHROM', '高效色谱仪', 1, 5000000, 5000000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId, productId).first<{ id: number }>();
    const contractItemId = ciRes!.id;

    await env.DB.prepare(`
      INSERT OR IGNORE INTO organization_unit (id, name, normalized_name, type, created_at, updated_at)
      VALUES (9940, '清华大学生命科学馆', '清华大学生命科学馆', 'department', '${NOW}', '${NOW}')
    `).run();

    const aRes = await env.DB.prepare(`
      INSERT INTO asset (source_type, contract_item_id, brand, brand_normalized, model, model_normalized, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, row_version, created_at, updated_at)
      VALUES ('our_contract', ?, 'RD', 'rd', 'SC04-CHROM', 'sc04-chrom', 9940, 9940, 1, 'planned', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractItemId).first<{ id: number }>();
    const assetId = aRes!.id;
    await env.DB.prepare(`
      INSERT INTO supply_allocation (
        contract_item_id, allocation_source_type, inventory_item_id,
        allocated_quantity, status, created_at, updated_at
      ) VALUES (?, 'on_hand_item', ?, 1, 'active', '${NOW}', '${NOW}')
    `).bind(contractItemId, invItemId).run();

    // 4. 创建交付单
    const createRes = await call('/api/v1/deliveries', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        carrierName: '顺丰速运',
        trackingNo: 'SF8400001',
        recipientName: '张教授',
        recipientPhone: '13900008400',
        shippingAddress: '清华大学生命科学馆201',
        idempotencyKey: 'sc04-create-delivery-1',
        items: [
          {
            contractItemId,
            inventoryItemId: invItemId,
            quantity: 1,
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const createJson = (await createRes.json()) as any;
    const deliveryId = createJson.data.id;
    expect(deliveryId).toBeDefined();

    // 合同详情直接返回同一发货事实，供合同页原位展示和继续办理。
    const contractDetailRes = await call(`/api/v1/contracts/${contractId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(contractDetailRes.status).toBe(200);
    const contractDetail = (await contractDetailRes.json()) as any;
    expect(contractDetail.data.shipments).toContainEqual(
      expect.objectContaining({
        id: deliveryId,
        deliveryNo: createJson.data.deliveryNo,
        status: 'draft',
        carrierName: '顺丰速运',
        trackingNo: 'SF8400001',
        recipientContact: '张教授',
        recipientPhone: '13900008400',
      }),
    );

    // 5. 备货并发货确认
    const readyRes = await call(`/api/v1/deliveries/${deliveryId}/ready`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ rowVersion: 1, idempotencyKey: 'sc04-ready-delivery-1' }),
    });
    expect(readyRes.status).toBe(200);
    const shipRes = await call(`/api/v1/deliveries/${deliveryId}/ship`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        shippedDate: '2026-09-12',
        carrierName: '顺丰特快',
        trackingNo: 'SF8400001-FAST',
        rowVersion: 2,
        idempotencyKey: 'sc04-ship-delivery-1',
      }),
    });
    expect(shipRes.status).toBe(200);

    // 验证库存已扣减转给客户
    const invItem = await env.DB.prepare(`SELECT * FROM inventory_item WHERE id = ?`).bind(invItemId).first<any>();
    expect(invItem.custody_status).toBe('customer');

    // 验证库存出库流水
    const movement = await env.DB.prepare(
      `SELECT * FROM inventory_movement WHERE inventory_item_id = ? AND movement_type = 'issue'`,
    ).bind(invItemId).first<any>();
    expect(movement).toBeDefined();
    expect(movement.quantity).toBe(1);
    expect(movement.reference_id).toBe(deliveryId);

    // 验证设备已绑定序列号并激活
    const boundAsset = await env.DB.prepare(`SELECT * FROM asset WHERE id = ?`).bind(assetId).first<any>();
    expect(boundAsset.serial_no).toBe('SN-SC04-001');
    expect(boundAsset.lifecycle_status).toBe('active');
    expect(boundAsset.delivery_date).toBe('2026-09-12');

    // 6. 客户签收
    const delItemRow = await env.DB.prepare('SELECT id FROM delivery_item WHERE delivery_order_id = ?').bind(deliveryId).first<any>();
    const receiveRes = await call(`/api/v1/deliveries/${deliveryId}/receive`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        receiptDate: '2026-09-13',
        recipientSignName: '张教授',
        notes: '仪器开箱外观完好',
        items: [
          {
            deliveryItemId: delItemRow.id,
            receivedQuantity: 1,
          },
        ],
        rowVersion: 3,
        idempotencyKey: 'sc04-receive-delivery-1',
      }),
    });
    expect(receiveRes.status).toBe(200);

    // 验证交付单状态变更为 delivered
    const doRow = await env.DB.prepare(`SELECT * FROM delivery_order WHERE id = ?`).bind(deliveryId).first<any>();
    expect(doRow.status).toBe('delivered');

    // 验证设备验收日期
    const acceptedAsset = await env.DB.prepare(`SELECT * FROM asset WHERE id = ?`).bind(assetId).first<any>();
    expect(acceptedAsset.acceptance_date).toBe('2026-09-13');
  });

  it('发货误录冲销闭环：发货 -> 冲销 -> 恢复库存 -> 解绑设备序列号', async () => {
    const adminToken = 'token_sc04_admin';

    // 1. 获取已有的产品与供应商
    const prod = await env.DB.prepare(`SELECT id FROM product WHERE model = 'SC04-CHROM'`).first<any>();
    const sup = await env.DB.prepare(`SELECT id FROM supplier LIMIT 1`).first<any>();

    // 入库第二台设备
    const invRes = await env.DB.prepare(`
      INSERT INTO inventory_item (brand, model, serial_no, normalized_serial_no, product_id, supplier_id, ownership, custody_status, intended_use, quality_status, inbound_date, row_version, created_at, updated_at)
      VALUES ('RD', 'SC04-CHROM', 'SN-SC04-002', 'SN-SC04-002', ?, ?, 'company', 'company', 'sale', 'qualified', '2026-01-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(prod.id, sup.id).first<{ id: number }>();
    const invItemId = invRes!.id;

    const cRes = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260901842', 'SC04 冲销测试合同', 'performing', 5000000, 5000000, 8841, 8841, '2026-09-02', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const contractId = cRes!.id;

    const ciRes = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 1, ?, 'RD', 'SC04-CHROM', '高效色谱仪', 1, 5000000, 5000000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId, prod.id).first<{ id: number }>();
    const contractItemId = ciRes!.id;

    const aRes = await env.DB.prepare(`
      INSERT INTO asset (source_type, contract_item_id, brand, brand_normalized, model, model_normalized, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, row_version, created_at, updated_at)
      VALUES ('our_contract', ?, 'RD', 'rd', 'SC04-CHROM', 'sc04-chrom', 9940, 9940, 1, 'planned', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractItemId).first<{ id: number }>();
    const assetId = aRes!.id;
    await env.DB.prepare(`
      INSERT INTO supply_allocation (
        contract_item_id, allocation_source_type, inventory_item_id,
        allocated_quantity, status, created_at, updated_at
      ) VALUES (?, 'on_hand_item', ?, 1, 'active', '${NOW}', '${NOW}')
    `).bind(contractItemId, invItemId).run();

    // 2. 创建交付单并确认发货
    const createRes = await call('/api/v1/deliveries', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        items: [{ contractItemId, inventoryItemId: invItemId, quantity: 1 }],
        idempotencyKey: 'sc04-create-delivery-2',
      }),
    });
    const deliveryId = ((await createRes.json()) as any).data.id;

    await call(`/api/v1/deliveries/${deliveryId}/ready`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ rowVersion: 1, idempotencyKey: 'sc04-ready-delivery-2' }),
    });
    await call(`/api/v1/deliveries/${deliveryId}/ship`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        shippedDate: '2026-09-12',
        rowVersion: 2,
        idempotencyKey: 'sc04-ship-delivery-2',
      }),
    });

    // 验证此时在客户处且已绑定
    expect((await env.DB.prepare(`SELECT custody_status FROM inventory_item WHERE id = ?`).bind(invItemId).first<any>()).custody_status).toBe('customer');
    expect((await env.DB.prepare(`SELECT serial_no FROM asset WHERE id = ?`).bind(assetId).first<any>()).serial_no).toBe('SN-SC04-002');

    // 3. 执行误录冲销
    const revRes = await call(`/api/v1/deliveries/${deliveryId}/reverse`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        reason: '库房扫错条码，实际未发货出库',
        rowVersion: 3,
      }),
    });
    expect(revRes.status).toBe(200);

    // 4. 验证库存还原为公司保管
    expect((await env.DB.prepare(`SELECT custody_status FROM inventory_item WHERE id = ?`).bind(invItemId).first<any>()).custody_status).toBe('company');

    // 5. 验证冲销流水
    const revMov = await env.DB.prepare(
      `SELECT * FROM inventory_movement WHERE inventory_item_id = ? AND movement_type = 'reversal'`,
    ).bind(invItemId).first<any>();
    expect(revMov).toBeDefined();
    expect(revMov.quantity).toBe(1);

    // 6. 验证设备解绑
    const resetAsset = await env.DB.prepare(`SELECT * FROM asset WHERE id = ?`).bind(assetId).first<any>();
    expect(resetAsset.serial_no).toBeNull();
    expect(resetAsset.lifecycle_status).toBe('planned');

    // 7. 验证冲销记录
    const revRecord = await env.DB.prepare(`SELECT * FROM delivery_reversal WHERE delivery_order_id = ?`).bind(deliveryId).first<any>();
    expect(revRecord.reason).toContain('库房扫错条码');
  });
});
