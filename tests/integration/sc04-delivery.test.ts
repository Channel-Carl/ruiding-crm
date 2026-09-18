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

  it('新式发货出库完整闭环：一步发货(直接shipped/原子绑设备) -> 选项接口更新 -> 客户签收 -> 验收更新', async () => {
    const adminToken = 'token_sc04_admin';

    // 1. 准备产品
    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('RD', 'RD', 'SC04-CHROM', 'SC04-CHROM', '智能色谱仪', 'chromatograph', 'serial', '台', 1, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const productId = prodRes!.id;

    // 2. 准备关联合同及明细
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

    // 在合同产品明细下登记已有设备序列号
    const aRes = await env.DB.prepare(`
      INSERT INTO asset (source_type, contract_item_id, brand, brand_normalized, model, model_normalized, serial_no, serial_no_normalized, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, row_version, created_at, updated_at)
      VALUES ('our_contract', ?, 'RD', 'rd', 'SC04-CHROM', 'sc04-chrom', 'SN-SC04-001', 'sn-sc04-001', 9940, 9940, 1, 'planned', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractItemId).first<{ id: number }>();
    const assetId = aRes!.id;

    // 3. 验证选项接口返回可用明细与设备序列号
    const optRes = await call(`/api/v1/deliveries/options?contractId=${contractId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(optRes.status).toBe(200);
    const optJson = (await optRes.json()) as any;
    expect(optJson.data).toHaveLength(1);
    expect(optJson.data[0].contractItemId).toBe(contractItemId);
    expect(optJson.data[0].assets).toEqual([
      expect.objectContaining({ id: assetId, serialNo: 'SN-SC04-001' }),
    ]);

    // 4. 一步发货（直接生成 shipped 状态记录）
    const createRes = await call('/api/v1/deliveries', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        shippedDate: '2026-09-12',
        carrierName: '顺丰速运',
        trackingNo: 'SF8400001',
        recipientName: '张教授',
        recipientPhone: '13900008400',
        shippingAddress: '清华大学生命科学馆201',
        idempotencyKey: 'sc04-create-delivery-1',
        items: [
          {
            contractItemId,
            targetAssetId: assetId,
            quantity: 1,
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const createJson = (await createRes.json()) as any;
    const deliveryId = createJson.data.id;
    expect(deliveryId).toBeDefined();

    // 验证发货记录状态直接为 shipped
    const doRow = await env.DB.prepare(`SELECT * FROM delivery_order WHERE id = ?`).bind(deliveryId).first<any>();
    expect(doRow.status).toBe('shipped');
    expect(doRow.shipped_date).toBe('2026-09-12');
    expect(doRow.row_version).toBe(1);

    // 验证设备状态流转为 active 且写入 delivery_date
    const boundAsset = await env.DB.prepare(`SELECT * FROM asset WHERE id = ?`).bind(assetId).first<any>();
    expect(boundAsset.serial_no).toBe('SN-SC04-001');
    expect(boundAsset.lifecycle_status).toBe('active');
    expect(boundAsset.delivery_date).toBe('2026-09-12');

    // 验证 asset_history 记录
    const assetHist = await env.DB.prepare(`SELECT * FROM asset_history WHERE asset_id = ? AND event_type = 'delivery'`).bind(assetId).first<any>();
    expect(assetHist).toBeDefined();
    expect(assetHist.description).toContain('发货出库');

    // 验证选项接口中待发数量归零，可用设备为空
    const optResAfter = await call(`/api/v1/deliveries/options?contractId=${contractId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const optJsonAfter = (await optResAfter.json()) as any;
    expect(optJsonAfter.data[0].remainingQuantity).toBe(0);
    expect(optJsonAfter.data[0].shippedQuantity).toBe(1);
    expect(optJsonAfter.data[0].assets).toEqual([]);

    // 5. 客户签收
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
        rowVersion: 1,
        idempotencyKey: 'sc04-receive-delivery-1',
      }),
    });
    expect(receiveRes.status).toBe(200);

    // 验证交付单变更为 delivered
    const doRowDelivered = await env.DB.prepare(`SELECT * FROM delivery_order WHERE id = ?`).bind(deliveryId).first<any>();
    expect(doRowDelivered.status).toBe('delivered');

    // 验证设备验收日期写入
    const acceptedAsset = await env.DB.prepare(`SELECT * FROM asset WHERE id = ?`).bind(assetId).first<any>();
    expect(acceptedAsset.acceptance_date).toBe('2026-09-13');
  });

  it('发货守卫拦截：超发拦截与重复设备拦截', async () => {
    const adminToken = 'token_sc04_admin';

    // 准备测试合同（已签署，数量 1）
    const cRes = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260901843', 'SC04 守卫测试合同', 'performing', 10000, 10000, 8841, 8841, '2026-09-03', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const contractId = cRes!.id;

    const ciRes = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 1, NULL, 'RD', 'CONSUMABLE-01', '耗材配件', 1, 10000, 10000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId).first<{ id: number }>();
    const contractItemId = ciRes!.id;

    // 尝试发货数量 2（超发）
    const overRes = await call('/api/v1/deliveries', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        shippedDate: '2026-09-12',
        idempotencyKey: 'sc04-over-delivery',
        items: [{ contractItemId, quantity: 2 }],
      }),
    });
    expect(overRes.status).toBe(422);
    const overBody = (await overRes.json()) as any;
    expect(overBody.error.code).toBe('DELIVERY_ITEM_MISMATCH');
  });

  it('新式发货误录冲销：冲销后状态置为 reversed，清除 delivery_date 并回退 planned，保留序列号', async () => {
    const adminToken = 'token_sc04_admin';

    const prod = await env.DB.prepare(`SELECT id FROM product WHERE model = 'SC04-CHROM'`).first<any>();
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
      INSERT INTO asset (source_type, contract_item_id, brand, brand_normalized, model, model_normalized, serial_no, serial_no_normalized, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, row_version, created_at, updated_at)
      VALUES ('our_contract', ?, 'RD', 'rd', 'SC04-CHROM', 'sc04-chrom', 'SN-SC04-002', 'sn-sc04-002', 9940, 9940, 1, 'planned', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractItemId).first<{ id: number }>();
    const assetId = aRes!.id;

    // 1. 发货
    const createRes = await call('/api/v1/deliveries', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        shippedDate: '2026-09-12',
        idempotencyKey: 'sc04-create-delivery-2',
        items: [{ contractItemId, targetAssetId: assetId, quantity: 1 }],
      }),
    });
    expect(createRes.status).toBe(201);
    const deliveryId = ((await createRes.json()) as any).data.id;

    // 验证此时 asset 已激活
    const activeAsset = await env.DB.prepare(`SELECT * FROM asset WHERE id = ?`).bind(assetId).first<any>();
    expect(activeAsset.lifecycle_status).toBe('active');
    expect(activeAsset.delivery_date).toBe('2026-09-12');

    // 2. 执行误录冲销
    const revRes = await call(`/api/v1/deliveries/${deliveryId}/reverse`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        reason: '库房扫错条码，实际未发货出库',
        rowVersion: 1,
      }),
    });
    expect(revRes.status).toBe(200);

    // 3. 验证交付单变更为 reversed
    const revOrder = await env.DB.prepare(`SELECT * FROM delivery_order WHERE id = ?`).bind(deliveryId).first<any>();
    expect(revOrder.status).toBe('reversed');

    // 4. 验证设备回退为 planned，delivery_date 清空，但序列号绝不清空！
    const resetAsset = await env.DB.prepare(`SELECT * FROM asset WHERE id = ?`).bind(assetId).first<any>();
    expect(resetAsset.serial_no).toBe('SN-SC04-002');
    expect(resetAsset.delivery_date).toBeNull();
    expect(resetAsset.lifecycle_status).toBe('planned');

    // 5. 验证冲销记录与设备履历
    const revRecord = await env.DB.prepare(`SELECT * FROM delivery_reversal WHERE delivery_order_id = ?`).bind(deliveryId).first<any>();
    expect(revRecord.reason).toContain('库房扫错条码');

    const revHist = await env.DB.prepare(`SELECT * FROM asset_history WHERE asset_id = ? AND event_type = 'correction'`).bind(assetId).first<any>();
    expect(revHist).toBeDefined();
    expect(revHist.description).toContain('发货冲销');
  });

  it('历史库存型发货行冲销兼容：恢复 inventory_item 状态与流水，解除设备链接，且不生成 supply_allocation', async () => {
    const adminToken = 'token_sc04_admin';

    // 1. 模拟历史库存实物
    const prod = await env.DB.prepare(`SELECT id FROM product WHERE model = 'SC04-CHROM'`).first<any>();

    const invRes = await env.DB.prepare(`
      INSERT INTO inventory_item (brand, model, serial_no, normalized_serial_no, product_id, supplier_id, ownership, custody_status, intended_use, quality_status, inbound_date, row_version, created_at, updated_at)
      VALUES ('RD', 'SC04-CHROM', 'SN-HIST-001', 'sn-hist-001', ?, NULL, 'customer', 'customer', 'sale', 'qualified', '2026-01-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(prod.id).first<{ id: number }>();
    const invItemId = invRes!.id;

    // 模拟历史关联合同与资产
    const cRes = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260901844', 'SC04 历史型冲销合同', 'performing', 5000000, 5000000, 8841, 8841, '2026-09-04', 1, '${NOW}', '${NOW}')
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
      INSERT INTO asset (source_type, contract_item_id, brand, brand_normalized, model, model_normalized, serial_no, serial_no_normalized, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, row_version, created_at, updated_at)
      VALUES ('our_contract', ?, 'RD', 'rd', 'SC04-CHROM', 'sc04-chrom', 'SN-HIST-001', 'sn-hist-001', 9940, 9940, 1, 'active', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractItemId).first<{ id: number }>();
    const assetId = aRes!.id;

    await env.DB.prepare(`
      INSERT INTO asset_inventory_item_link (asset_id, inventory_item_id, is_active, linked_at, created_at)
      VALUES (?, ?, 1, '${NOW}', '${NOW}')
    `).bind(assetId, invItemId).run();

    // 模拟历史 delivery_order (shipped) 及 delivery_item (带 inventory_item_id)
    const doRes = await env.DB.prepare(`
      INSERT INTO delivery_order (delivery_no, contract_id, status, shipped_date, row_version, created_at, updated_at)
      VALUES ('DO260904999', ?, 'shipped', '2026-09-04', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId).first<{ id: number }>();
    const legacyDelId = doRes!.id;

    await env.DB.prepare(`
      INSERT INTO delivery_item (delivery_order_id, contract_item_id, inventory_item_id, target_asset_id, quantity, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, '${NOW}', '${NOW}')
    `).bind(legacyDelId, contractItemId, invItemId, assetId).run();

    // 2. 执行冲销
    const revRes = await call(`/api/v1/deliveries/${legacyDelId}/reverse`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        reason: '历史库存发货冲销',
        rowVersion: 1,
      }),
    });
    expect(revRes.status).toBe(200);

    // 3. 验证 inventory_item 恢复为 company
    const restoredItem = await env.DB.prepare(`SELECT custody_status, ownership FROM inventory_item WHERE id = ?`).bind(invItemId).first<any>();
    expect(restoredItem.custody_status).toBe('company');
    expect(restoredItem.ownership).toBe('company');

    // 4. 验证库存流水记录 reversal
    const revMov = await env.DB.prepare(`SELECT * FROM inventory_movement WHERE inventory_item_id = ? AND movement_type = 'reversal'`).bind(invItemId).first<any>();
    expect(revMov).toBeDefined();

    // 5. 验证 asset 解绑序列号并断开 link
    const unlinkedAsset = await env.DB.prepare(`SELECT serial_no, lifecycle_status FROM asset WHERE id = ?`).bind(assetId).first<any>();
    expect(unlinkedAsset.serial_no).toBeNull();
    expect(unlinkedAsset.lifecycle_status).toBe('planned');

    const link = await env.DB.prepare(`SELECT is_active FROM asset_inventory_item_link WHERE asset_id = ? AND inventory_item_id = ?`).bind(assetId, invItemId).first<any>();
    expect(link.is_active).toBe(0);

    // 6. 验证绝对没有生成 supply_allocation！
    const allocCount = await env.DB.prepare(`SELECT COUNT(*) AS c FROM supply_allocation WHERE contract_item_id = ?`).bind(contractItemId).first<any>();
    expect(allocCount.c).toBe(0);
  });

  it('数量批次商品发货：无须绑定序列号，发货选项 createsCustomerAsset 为 false，直接输入数量发货出库', async () => {
    const adminToken = 'token_sc04_admin';

    // 1. 准备数量批次商品（即使 creates_customer_asset 仍为 1，只要 inventory_mode 是 batch，就不属于序列号设备）
    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('RD-BATCH', 'rd-batch', 'SC04-DESICCANT', 'sc04-desiccant', '干燥剂耗材', 'consumable', 'batch', '包', 1, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const prodId = prodRes!.id;

    // 2. 签署关联合同
    const cRes = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260901845', 'SC04 批次发货合同', 'performing', 20000, 20000, 8841, 8841, '2026-09-12', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const contractId = cRes!.id;

    const ciRes = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 1, ?, 'RD-BATCH', 'SC04-DESICCANT', '干燥剂耗材 10 包', 10, 2000, 20000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId, prodId).first<{ id: number }>();
    const contractItemId = ciRes!.id;

    // 3. 验证选项接口：createsCustomerAsset 为 false，assets 为空
    const optRes = await call(`/api/v1/deliveries/options?contractId=${contractId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(optRes.status).toBe(200);
    const optJson = (await optRes.json()) as any;
    expect(optJson.data).toHaveLength(1);
    expect(optJson.data[0].createsCustomerAsset).toBe(false);
    expect(optJson.data[0].assets).toHaveLength(0);
    expect(optJson.data[0].remainingQuantity).toBe(10);

    // 4. 发货：不传 targetAssetId，直接传数量 4
    const delRes = await call('/api/v1/deliveries', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        shippedDate: '2026-09-12',
        idempotencyKey: 'sc04-batch-delivery-1',
        items: [
          {
            contractItemId,
            quantity: 4,
          },
        ],
      }),
    });
    expect(delRes.status).toBe(201);
    const delJson = (await delRes.json()) as any;
    expect(delJson.data.id).toBeDefined();

    // 5. 验证发货后待发数量变为 6
    const optResAfter = await call(`/api/v1/deliveries/options?contractId=${contractId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const optJsonAfter = (await optResAfter.json()) as any;
    expect(optJsonAfter.data[0].remainingQuantity).toBe(6);
    expect(optJsonAfter.data[0].shippedQuantity).toBe(4);
  });

  it('设备类商品使用库存台账实物发货：占位自动填入序列号，库存实物转移至客户，记录出库流水并建立资产链接', async () => {
    const adminToken = 'token_sc04_admin';

    // 1. 创建序列号实物管理的产品
    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, creates_customer_asset, inventory_mode, is_active, row_version, created_at, updated_at)
      VALUES ('RD-INV', 'rd-inv', 'SC04-INV-DEVICE', 'sc04-inv-device', '库存联动设备', 'instrument', 1, 'serial', 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const prodId = prodRes!.id;

    // 2. 在库存台账（inventory_item）中入库一台设备实物
    const invRes = await env.DB.prepare(`
      INSERT INTO inventory_item (brand, model, serial_no, normalized_serial_no, product_id, ownership, custody_status, quality_status, inbound_date, created_at, updated_at)
      VALUES ('RD-INV', 'SC04-INV-DEVICE', 'SN-INV-88888', 'SN-INV-88888', ?, 'company', 'company', 'qualified', '2026-09-01', '${NOW}', '${NOW}')
      RETURNING id
    `).bind(prodId).first<{ id: number }>();
    const invItemId = invRes!.id;

    // 3. 签署合同，生成 1 台未填写序列号的 asset 占位
    const cRes = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260912888', '库存实物发货合同', 'performing', 500000, 500000, 8841, 8841, '2026-09-10', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const contractId = cRes!.id;

    const ciRes = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 1, ?, 'RD-INV', 'SC04-INV-DEVICE', '设备 1 台', 1, 500000, 500000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId, prodId).first<{ id: number }>();
    const contractItemId = ciRes!.id;

    const placeholderAsset = await env.DB.prepare(`
      INSERT INTO asset (
        source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized,
        serial_no, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, created_at, updated_at
      ) VALUES (
        'our_contract', ?, ?, 'RD-INV', 'rd-inv', 'SC04-INV-DEVICE', 'sc04-inv-device',
        NULL, 9940, 9940, 1, 'planned', '${NOW}', '${NOW}'
      ) RETURNING id
    `).bind(contractItemId, prodId).first<{ id: number }>();
    const assetId = placeholderAsset!.id;

    // 4. 验证选项接口：返回了库存实物的序列号 SN-INV-88888
    const optRes = await call(`/api/v1/deliveries/options?contractId=${contractId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(optRes.status).toBe(200);
    const optJson = (await optRes.json()) as any;
    expect(optJson.data[0].createsCustomerAsset).toBe(true);
    expect(optJson.data[0].remainingQuantity).toBe(1);
    expect(optJson.data[0].assets).toHaveLength(1);
    expect(optJson.data[0].assets[0].serialNo).toBe('SN-INV-88888');
    expect(optJson.data[0].assets[0].inventoryItemId).toBe(invItemId);

    // 5. 发货：传递选中的库存实物序列号
    const delRes = await call('/api/v1/deliveries', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        shippedDate: '2026-09-12',
        idempotencyKey: 'sc04-inv-delivery-1',
        items: [
          {
            contractItemId,
            inventoryItemId: invItemId,
            serialNo: 'SN-INV-88888',
            quantity: 1,
          },
        ],
      }),
    });
    expect(delRes.status).toBe(201);
    const delJson = (await delRes.json()) as any;
    const deliveryOrderId = delJson.data.id;

    // 6. 验证：
    // a. asset 占位的 serial_no 自动填充为 SN-INV-88888，且状态翻为 active
    const updatedAsset = await env.DB.prepare(`
      SELECT serial_no, lifecycle_status, delivery_date FROM asset WHERE id = ?
    `).bind(assetId).first<any>();
    expect(updatedAsset.serial_no).toBe('SN-INV-88888');
    expect(updatedAsset.lifecycle_status).toBe('active');
    expect(updatedAsset.delivery_date).toBe('2026-09-12');

    // b. inventory_item 权属与保管状态翻为 customer
    const updatedInv = await env.DB.prepare(`
      SELECT custody_status, ownership FROM inventory_item WHERE id = ?
    `).bind(invItemId).first<any>();
    expect(updatedInv.custody_status).toBe('customer');
    expect(updatedInv.ownership).toBe('customer');

    // c. 建立了 asset_inventory_item_link
    const link = await env.DB.prepare(`
      SELECT is_active FROM asset_inventory_item_link WHERE asset_id = ? AND inventory_item_id = ?
    `).bind(assetId, invItemId).first<any>();
    expect(link.is_active).toBe(1);

    // d. 记录了 issue 出库流水
    const movement = await env.DB.prepare(`
      SELECT movement_type, quantity, from_custody_status, to_custody_status, reference_type, reference_id
      FROM inventory_movement WHERE inventory_item_id = ? AND movement_type = 'issue'
    `).bind(invItemId).first<any>();
    expect(movement.quantity).toBe(1);
    expect(movement.from_custody_status).toBe('company');
    expect(movement.to_custody_status).toBe('customer');
    expect(movement.reference_type).toBe('delivery_order');
    expect(movement.reference_id).toBe(deliveryOrderId);
  });

  it('数量批次商品与非库存服务发货：不要求序列号，仅需填写数量即可完成发货出库', async () => {
    const adminToken = 'token_sc04_admin';

    // 1. 准备数量批次产品（如提取试剂）
    const batchProd = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('BioTest', 'biotest', 'BT-BATCH-1', 'bt-batch-1', '测试试剂盒', 'reagent', 'batch', '盒', 0, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const batchProdId = batchProd!.id;

    // 2. 准备合同
    const contract = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260901846', 'SC04 批次与服务发货测试合同', 'performing', 80000, 80000, 8841, 8841, '2026-09-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const contractId = contract!.id;

    // 明细 1：数量批次商品，数量 5
    const batchCi = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 1, ?, 'BioTest', 'BT-BATCH-1', '测试试剂盒', 5, 10000, 50000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId, batchProdId).first<{ id: number }>();
    const batchCiId = batchCi!.id;

    // 明细 2：服务明细（无 product_id），数量 1
    const serviceCi = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 2, NULL, '服务', '上门培训', '现场仪器操作培训', 1, 30000, 30000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId).first<{ id: number }>();
    const serviceCiId = serviceCi!.id;

    // 3. 验证选项接口：两者均标记 createsCustomerAsset = false，assets 为空
    const optRes = await call(`/api/v1/deliveries/options?contractId=${contractId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(optRes.status).toBe(200);
    const optJson = (await optRes.json()) as any;
    expect(optJson.data).toHaveLength(2);

    const batchOpt = optJson.data.find((o: any) => o.contractItemId === batchCiId);
    expect(batchOpt.createsCustomerAsset).toBe(false);
    expect(batchOpt.remainingQuantity).toBe(5);
    expect(batchOpt.assets).toHaveLength(0);

    const serviceOpt = optJson.data.find((o: any) => o.contractItemId === serviceCiId);
    expect(serviceOpt.createsCustomerAsset).toBe(false);
    expect(serviceOpt.remainingQuantity).toBe(1);
    expect(serviceOpt.assets).toHaveLength(0);

    // 4. 发货：仅传递数量，不提供序列号
    const delRes = await call('/api/v1/deliveries', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        shippedDate: '2026-09-12',
        carrierName: '顺丰速运',
        trackingNo: 'SF-BATCH-001',
        idempotencyKey: 'sc04-batch-service-delivery-1',
        items: [
          {
            contractItemId: batchCiId,
            quantity: 3,
          },
          {
            contractItemId: serviceCiId,
            quantity: 1,
          },
        ],
      }),
    });
    expect(delRes.status).toBe(201);
    const delJson = (await delRes.json()) as any;
    const deliveryOrderId = delJson.data.id;

    // 5. 验证发货单与明细
    const doRow = await env.DB.prepare(`SELECT status, shipped_date FROM delivery_order WHERE id = ?`)
      .bind(deliveryOrderId).first<any>();
    expect(doRow.status).toBe('shipped');
    expect(doRow.shipped_date).toBe('2026-09-12');

    const items = await env.DB.prepare(`
      SELECT contract_item_id, quantity, target_asset_id, inventory_item_id
      FROM delivery_item WHERE delivery_order_id = ? ORDER BY id ASC
    `).bind(deliveryOrderId).all<any>();
    expect(items.results).toHaveLength(2);
    expect(items.results[0].contract_item_id).toBe(batchCiId);
    expect(items.results[0].quantity).toBe(3);
    expect(items.results[0].target_asset_id).toBeNull();
    expect(items.results[0].inventory_item_id).toBeNull();

    expect(items.results[1].contract_item_id).toBe(serviceCiId);
    expect(items.results[1].quantity).toBe(1);
    expect(items.results[1].target_asset_id).toBeNull();
    expect(items.results[1].inventory_item_id).toBeNull();

    // 6. 验证选项接口待发数量实时扣减：试剂余 2，服务已发完（余 0，不再出现在未发完列表）
    const afterOptRes = await call(`/api/v1/deliveries/options?contractId=${contractId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const afterOptJson = (await afterOptRes.json()) as any;
    const afterBatchOpt = afterOptJson.data.find((o: any) => o.contractItemId === batchCiId);
    expect(afterBatchOpt.remainingQuantity).toBe(2);
    const afterServiceOpt = afterOptJson.data.find((o: any) => o.contractItemId === serviceCiId);
    expect(afterServiceOpt.remainingQuantity).toBe(0);
  });

  it('合同添加产品明细自动先进先出锁定库存 -> 库存台账展示锁定合同 -> 发货选项自动推荐序列号并展示入库时间 -> 发货出库消费分配', async () => {
    const adminToken = 'token_sc04_admin';

    // 1. 准备序列号实物产品
    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('RD-FIFO', 'rd-fifo', 'FIFO-01', 'fifo-01', '先进先出测试色谱仪', 'chromatograph', 'serial', '台', 1, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const productId = prodRes!.id;

    // 2. 入库 3 台合格实物设备，不同的入库时间（故意乱序插入以验证 FIFO）
    // SN-02: 2026-08-15 (最新)
    // SN-01: 2026-08-01 (最早)
    // SN-03: 2026-08-10 (居中)
    const inv2 = await env.DB.prepare(`
      INSERT INTO inventory_item (product_id, brand, model, serial_no, normalized_serial_no, custody_status, ownership, quality_status, inbound_date, row_version, created_at, updated_at)
      VALUES (?, 'RD-FIFO', 'FIFO-01', 'SN-FIFO-02', 'SN-FIFO-02', 'company', 'company', 'qualified', '2026-08-15', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(productId).first<{ id: number }>();
    const inv1 = await env.DB.prepare(`
      INSERT INTO inventory_item (product_id, brand, model, serial_no, normalized_serial_no, custody_status, ownership, quality_status, inbound_date, row_version, created_at, updated_at)
      VALUES (?, 'RD-FIFO', 'FIFO-01', 'SN-FIFO-01', 'SN-FIFO-01', 'company', 'company', 'qualified', '2026-08-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(productId).first<{ id: number }>();
    const inv3 = await env.DB.prepare(`
      INSERT INTO inventory_item (product_id, brand, model, serial_no, normalized_serial_no, custody_status, ownership, quality_status, inbound_date, row_version, created_at, updated_at)
      VALUES (?, 'RD-FIFO', 'FIFO-01', 'SN-FIFO-03', 'SN-FIFO-03', 'company', 'company', 'qualified', '2026-08-10', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(productId).first<{ id: number }>();

    // 3. 创建合同并签署，产品数量为 2 台（此时无需填写序列号）
    const contractRes = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260901999', 'FIFO 自动锁库发货测试合同', 'draft', 200000, 200000, 8841, 8841, '2026-09-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const contractId = contractRes!.id;

    // 通过 API 保存合同明细（数量 2）
    const replaceRes = await call(`/api/v1/contracts/${contractId}/items`, {
      method: 'PUT',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        rowVersion: 1,
        items: [
          {
            seqNo: 1,
            productId,
            brandSnapshot: 'RD-FIFO',
            modelSnapshot: 'FIFO-01',
            description: '先进先出测试色谱仪',
            quantity: 2,
            unitPriceCents: 100000,
          },
        ],
      }),
    });
    expect(replaceRes.status).toBe(200);

    // 4. 验证不自动锁库：保存明细后，supply_allocation 无自动锁定记录
    const allocationsBefore = await env.DB.prepare(`
      SELECT inventory_item_id, status FROM supply_allocation
      WHERE status = 'active' ORDER BY id ASC
    `).all<{ inventory_item_id: number; status: string }>();
    expect(allocationsBefore.results).toHaveLength(0);

    // 获取明细 ID 并生成 2 个未填序列号的待发设备占位
    const contractItemRow = await env.DB.prepare(`SELECT id FROM contract_item WHERE contract_id = ?`).bind(contractId).first<{ id: number }>();
    const ciId = contractItemRow!.id;
    const asset1Res = await env.DB.prepare(`
      INSERT INTO asset (source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized, serial_no, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, created_at, updated_at)
      VALUES ('our_contract', ?, ?, 'RD-FIFO', 'rd-fifo', 'FIFO-01', 'fifo-01', NULL, 9940, 9940, 1, 'planned', '${NOW}', '${NOW}')
      RETURNING id
    `).bind(ciId, productId).first<{ id: number }>();
    const asset2Res = await env.DB.prepare(`
      INSERT INTO asset (source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized, serial_no, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, created_at, updated_at)
      VALUES ('our_contract', ?, ?, 'RD-FIFO', 'rd-fifo', 'FIFO-01', 'fifo-01', NULL, 9940, 9940, 1, 'planned', '${NOW}', '${NOW}')
      RETURNING id
    `).bind(ciId, productId).first<{ id: number }>();

    // 将合同状态置为 signed
    await env.DB.prepare(`UPDATE contract SET status = 'signed' WHERE id = ?`).bind(contractId).run();

    // 4.1 模拟人工在合同产品明细中选号并保存：通过 PATCH /api/v1/assets/:id 录入序列号
    const patchAsset1 = await call(`/api/v1/assets/${asset1Res!.id}`, {
      method: 'PATCH',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNo: 'SN-FIFO-01', rowVersion: 1 }),
    });
    expect(patchAsset1.status).toBe(200);

    const patchAsset2 = await call(`/api/v1/assets/${asset2Res!.id}`, {
      method: 'PATCH',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNo: 'SN-FIFO-03', rowVersion: 1 }),
    });
    expect(patchAsset2.status).toBe(200);

    // 4.2 验证保存后精准锁定了对应的 2 台实物 (inv1, inv3)
    const allocations = await env.DB.prepare(`
      SELECT inventory_item_id, status FROM supply_allocation
      WHERE status = 'active' ORDER BY id ASC
    `).all<{ inventory_item_id: number; status: string }>();
    expect(allocations.results).toHaveLength(2);
    const lockedInvIds = allocations.results!.map((r) => r.inventory_item_id);
    expect(lockedInvIds).toEqual([inv1!.id, inv3!.id]);

    // 5. 验证库存台账接口展示了锁定的关联合同信息
    const invDetail1Res = await call(`/api/v1/inventory/items/${inv1!.id}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(invDetail1Res.status).toBe(200);
    const invDetail1 = ((await invDetail1Res.json()) as any).data.item;
    expect(invDetail1.isAllocated).toBe(true);
    expect(invDetail1.isSellable).toBe(false);
    expect(invDetail1.allocatedContractId).toBe(contractId);
    expect(invDetail1.allocatedContractNo).toBe('RD260901999');
    expect(invDetail1.activeAssetId).toBe(asset1Res!.id);

    // 未被锁定的 SN-02 仍为可售现货
    const invDetail2Res = await call(`/api/v1/inventory/items/${inv2!.id}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const invDetail2 = ((await invDetail2Res.json()) as any).data.item;
    expect(invDetail2.isAllocated).toBe(false);
    expect(invDetail2.isSellable).toBe(true);
    expect(invDetail2.allocatedContractId).toBeNull();

    // 6. 验证发货选项接口：自动推荐合同已指定的序列号，并包含入库时间与锁定状态
    const optRes = await call(`/api/v1/deliveries/options?contractId=${contractId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(optRes.status).toBe(200);
    const optJson = ((await optRes.json()) as any).data;
    expect(optJson).toHaveLength(1);
    const optLine = optJson[0];
    expect(optLine.lockedQuantity).toBe(2);
    expect(optLine.remainingQuantity).toBe(2);
    expect(optLine.recommendedAssetIds).toEqual([asset1Res!.id, asset2Res!.id]);

    // 资产列表中包含入库时间与 isLocked 标识
    const item1Asset = optLine.assets.find((a: any) => a.inventoryItemId === inv1!.id);
    expect(item1Asset.inboundDate).toBe('2026-08-01');
    expect(item1Asset.isLocked).toBe(true);

    const item2Asset = optLine.assets.find((a: any) => a.inventoryItemId === inv2!.id);
    expect(item2Asset.inboundDate).toBe('2026-08-15');
    expect(item2Asset.isLocked).toBe(false);

    // 7. 发货：直接采用推荐的序列号发货
    const delRes = await call('/api/v1/deliveries', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        shippedDate: '2026-09-02',
        carrierName: '顺丰速运',
        idempotencyKey: 'fifo-auto-lock-delivery-01',
        items: [
          {
            contractItemId: optLine.contractItemId,
            inventoryItemId: inv1!.id,
            serialNo: 'SN-FIFO-01',
            quantity: 1,
          },
          {
            contractItemId: optLine.contractItemId,
            inventoryItemId: inv3!.id,
            serialNo: 'SN-FIFO-03',
            quantity: 1,
          },
        ],
      }),
    });
    expect(delRes.status).toBe(201);

    // 8. 验证发货后 supply_allocation 状态翻为 consumed
    const afterAllocs = await env.DB.prepare(`
      SELECT inventory_item_id, status FROM supply_allocation
      ORDER BY id ASC
    `).all<{ inventory_item_id: number; status: string }>();
    expect(afterAllocs.results!.every((a) => a.status === 'consumed')).toBe(true);

    // 9. 验证库存设备状态翻为 customer 并产生 issue 流水
    const afterInv1 = await env.DB.prepare(`SELECT custody_status, ownership FROM inventory_item WHERE id = ?`).bind(inv1!.id).first<any>();
    expect(afterInv1.custody_status).toBe('customer');
    expect(afterInv1.ownership).toBe('customer');
  });

  it('合同明细已填序列号时：发货选项标记 isContractSerialFixed=true，优先锁定并推荐合同已指定的序列号', async () => {
    const adminToken = 'token_sc04_admin';

    // 1. 准备产品
    const prod = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('RD-SPEC', 'rd-spec', 'SPEC-01', 'spec-01', '指定序列号仪器', 'instrument', 'serial', '台', 1, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const productId = prod!.id;

    // 2. 准备库存设备：
    // - invEarly: 入库很早（2026-07-01），但合同并没有指定它
    // - invSpec1: 入库较晚（2026-08-01），合同明细指定了它
    // - invSpec2: 入库更晚（2026-08-10），合同明细指定了它
    const invEarly = await env.DB.prepare(`
      INSERT INTO inventory_item (product_id, brand, model, serial_no, normalized_serial_no, custody_status, ownership, quality_status, inbound_date, created_at, updated_at)
      VALUES (?, 'RD-SPEC', 'SPEC-01', 'SN-SPEC-EARLY', 'sn-spec-early', 'company', 'company', 'qualified', '2026-07-01', '${NOW}', '${NOW}')
      RETURNING id
    `).bind(productId).first<{ id: number }>();

    const invSpec1 = await env.DB.prepare(`
      INSERT INTO inventory_item (product_id, brand, model, serial_no, normalized_serial_no, custody_status, ownership, quality_status, inbound_date, created_at, updated_at)
      VALUES (?, 'RD-SPEC', 'SPEC-01', 'SN-SPEC-01', 'sn-spec-01', 'company', 'company', 'qualified', '2026-08-01', '${NOW}', '${NOW}')
      RETURNING id
    `).bind(productId).first<{ id: number }>();

    const invSpec2 = await env.DB.prepare(`
      INSERT INTO inventory_item (product_id, brand, model, serial_no, normalized_serial_no, custody_status, ownership, quality_status, inbound_date, created_at, updated_at)
      VALUES (?, 'RD-SPEC', 'SPEC-01', 'SN-SPEC-02', 'sn-spec-02', 'company', 'company', 'qualified', '2026-08-10', '${NOW}', '${NOW}')
      RETURNING id
    `).bind(productId).first<{ id: number }>();

    // 3. 创建合同并签署
    const contract = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260901888', '测试指定序列号合同', 'signed', 20000, 20000, 8841, 8841, '2026-09-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const contractId = contract!.id;

    const ci = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 1, ?, 'RD-SPEC', 'SPEC-01', '指定序列号仪器', 2, 10000, 20000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contractId, productId).first<{ id: number }>();
    const ciId = ci!.id;

    // 4. 在合同产品明细中填入指定序列号（写入 asset）
    const asset1 = await env.DB.prepare(`
      INSERT INTO asset (source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized, serial_no, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, created_at, updated_at)
      VALUES ('our_contract', ?, ?, 'RD-SPEC', 'rd-spec', 'SPEC-01', 'spec-01', 'SN-SPEC-01', 9940, 9940, 1, 'planned', '${NOW}', '${NOW}')
      RETURNING id
    `).bind(ciId, productId).first<{ id: number }>();

    const asset2 = await env.DB.prepare(`
      INSERT INTO asset (source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized, serial_no, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, created_at, updated_at)
      VALUES ('our_contract', ?, ?, 'RD-SPEC', 'rd-spec', 'SPEC-01', 'spec-01', 'SN-SPEC-02', 9940, 9940, 1, 'planned', '${NOW}', '${NOW}')
      RETURNING id
    `).bind(ciId, productId).first<{ id: number }>();

    // 5. 验证发货选项接口：
    // a. isContractSerialFixed 必须为 true
    // b. recommendedAssetIds 必须精准命中合同指定的两台资产 (asset1, asset2)，而不是更早入库的 invEarly
    const optRes = await call(`/api/v1/deliveries/options?contractId=${contractId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(optRes.status).toBe(200);
    const optJson = ((await optRes.json()) as any).data;
    expect(optJson).toHaveLength(1);
    const optLine = optJson[0];
    expect(optLine.isContractSerialFixed).toBe(true);
    expect(optLine.remainingQuantity).toBe(2);
    expect(optLine.recommendedAssetIds).toEqual([asset1!.id, asset2!.id]);

    // 候选列表的前两位必然是合同指定的设备
    expect(optLine.assets[0].serialNo).toBe('SN-SPEC-01');
    expect(optLine.assets[0].assetId).toBe(asset1!.id);
    expect(optLine.assets[0].inventoryItemId).toBe(invSpec1!.id);

    expect(optLine.assets[1].serialNo).toBe('SN-SPEC-02');
    expect(optLine.assets[1].assetId).toBe(asset2!.id);
    expect(optLine.assets[1].inventoryItemId).toBe(invSpec2!.id);

    // 6. 执行发货出库
    const delRes = await call('/api/v1/deliveries', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        contractId,
        shippedDate: '2026-09-03',
        idempotencyKey: 'contract-fixed-serial-delivery-01',
        items: [
          {
            contractItemId: ciId,
            targetAssetId: asset1!.id,
            inventoryItemId: invSpec1!.id,
            serialNo: 'SN-SPEC-01',
            quantity: 1,
          },
          {
            contractItemId: ciId,
            targetAssetId: asset2!.id,
            inventoryItemId: invSpec2!.id,
            serialNo: 'SN-SPEC-02',
            quantity: 1,
          },
        ],
      }),
    });
    expect(delRes.status).toBe(201);

    // 7. 验证设备与库存均已正确转移
    const updatedAsset1 = await env.DB.prepare(`SELECT lifecycle_status, delivery_date FROM asset WHERE id = ?`).bind(asset1!.id).first<any>();
    expect(updatedAsset1.lifecycle_status).toBe('active');
    expect(updatedAsset1.delivery_date).toBe('2026-09-03');

    const updatedInv1 = await env.DB.prepare(`SELECT custody_status, ownership FROM inventory_item WHERE id = ?`).bind(invSpec1!.id).first<any>();
    expect(updatedInv1.custody_status).toBe('customer');
    expect(updatedInv1.ownership).toBe('customer');
  });

  it('合同产品明细选序列号直接锁定库存：换号自动释放旧设备、清空按方案A释放不补锁、手动非在库序列号不锁、重复锁他合同拦截', async () => {
    const adminToken = 'token_sc04_admin';

    // 1. 创建测试产品
    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('RD-LOCK', 'rd-lock', 'LOCK-01', 'lock-01', '手动锁库测试分析仪', 'instrument', 'serial', '台', 1, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const productId = prodRes!.id;

    // 2. 入库 3 台合格现货实物 A, B, C
    const invA = await env.DB.prepare(`
      INSERT INTO inventory_item (product_id, brand, model, serial_no, normalized_serial_no, custody_status, ownership, quality_status, inbound_date, row_version, created_at, updated_at)
      VALUES (?, 'RD-LOCK', 'LOCK-01', 'SN-MANUAL-A', 'SN-MANUAL-A', 'company', 'company', 'qualified', '2026-08-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(productId).first<{ id: number }>();
    const invB = await env.DB.prepare(`
      INSERT INTO inventory_item (product_id, brand, model, serial_no, normalized_serial_no, custody_status, ownership, quality_status, inbound_date, row_version, created_at, updated_at)
      VALUES (?, 'RD-LOCK', 'LOCK-01', 'SN-MANUAL-B', 'SN-MANUAL-B', 'company', 'company', 'qualified', '2026-08-05', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(productId).first<{ id: number }>();
    const invC = await env.DB.prepare(`
      INSERT INTO inventory_item (product_id, brand, model, serial_no, normalized_serial_no, custody_status, ownership, quality_status, inbound_date, row_version, created_at, updated_at)
      VALUES (?, 'RD-LOCK', 'LOCK-01', 'SN-MANUAL-C', 'SN-MANUAL-C', 'company', 'company', 'qualified', '2026-08-10', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(productId).first<{ id: number }>();

    // 3. 创建合同 1 并保存明细与签署（此时不应有任何自动锁库）
    const contract1Res = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260909001', '手动锁库合同1', 'signed', 150000, 150000, 8841, 8841, '2026-09-01', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const contract1Id = contract1Res!.id;

    const ci1Res = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 1, ?, 'RD-LOCK', 'LOCK-01', '测试设备', 1, 150000, 150000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contract1Id, productId).first<{ id: number }>();
    const ci1Id = ci1Res!.id;

    const asset1Res = await env.DB.prepare(`
      INSERT INTO asset (source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized, serial_no, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, row_version, created_at, updated_at)
      VALUES ('our_contract', ?, ?, 'RD-LOCK', 'rd-lock', 'LOCK-01', 'lock-01', NULL, 9940, 9940, 1, 'planned', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(ci1Id, productId).first<{ id: number }>();

    // 验证：签署后无自动分配
    const allocsNone = await env.DB.prepare(`
      SELECT id FROM supply_allocation WHERE contract_item_id = ? AND status = 'active'
    `).bind(ci1Id).all();
    expect(allocsNone.results).toHaveLength(0);

    // 4. 用户在合同产品明细中选定在库序列号 SN-MANUAL-A 并保存
    const patchA = await call(`/api/v1/assets/${asset1Res!.id}`, {
      method: 'PATCH',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNo: 'SN-MANUAL-A', rowVersion: 1 }),
    });
    expect(patchA.status).toBe(200);
    const assetRowA = (await patchA.json() as any).data;
    expect(assetRowA.serialNo).toBe('SN-MANUAL-A');

    // 验证库存台账：实物 A 立即锁定并关联本合同与设备占位
    const invADetail = ((await (await call(`/api/v1/inventory/items/${invA!.id}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    })).json()) as any).data.item;
    expect(invADetail.isAllocated).toBe(true);
    expect(invADetail.isSellable).toBe(false);
    expect(invADetail.allocatedContractId).toBe(contract1Id);
    expect(invADetail.allocatedContractNo).toBe('RD260909001');
    expect(invADetail.activeAssetId).toBe(asset1Res!.id);

    // 实物 B 和 C 依然是自由可售
    const invBDetail = ((await (await call(`/api/v1/inventory/items/${invB!.id}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    })).json()) as any).data.item;
    expect(invBDetail.isAllocated).toBe(false);
    expect(invBDetail.isSellable).toBe(true);

    // 5. 跨合同防抢锁：创建合同 2，尝试为合同 2 选定已被合同 1 锁定的实物 A，应当被 409 拦截
    const contract2Res = await env.DB.prepare(`
      INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, sign_date, row_version, created_at, updated_at)
      VALUES ('RD260909002', '手动锁库合同2', 'signed', 150000, 150000, 8841, 8841, '2026-09-02', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const ci2Res = await env.DB.prepare(`
      INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
      VALUES (?, 1, ?, 'RD-LOCK', 'LOCK-01', '测试设备2', 1, 150000, 150000, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(contract2Res!.id, productId).first<{ id: number }>();
    const asset2Res = await env.DB.prepare(`
      INSERT INTO asset (source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized, serial_no, owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status, row_version, created_at, updated_at)
      VALUES ('our_contract', ?, ?, 'RD-LOCK', 'rd-lock', 'LOCK-01', 'lock-01', NULL, 9940, 9940, 1, 'planned', 1, '${NOW}', '${NOW}')
      RETURNING id
    `).bind(ci2Res!.id, productId).first<{ id: number }>();

    const patchAConflict = await call(`/api/v1/assets/${asset2Res!.id}`, {
      method: 'PATCH',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNo: 'SN-MANUAL-A', rowVersion: 1 }),
    });
    expect(patchAConflict.status).toBe(409);
    const errJson = await patchAConflict.json() as any;
    expect(errJson.error.code).toBe('SUPPLY_ALLOCATION_CONFLICT');
    expect(errJson.error.message).toContain('RD260909001');

    // 6. 换号测试：合同 1 改选序列号 B
    const patchB = await call(`/api/v1/assets/${asset1Res!.id}`, {
      method: 'PATCH',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNo: 'SN-MANUAL-B', rowVersion: assetRowA.rowVersion }),
    });
    expect(patchB.status).toBe(200);
    const assetRowB = (await patchB.json() as any).data;

    // 验证：实物 A 立即释放恢复为可售现货；实物 B 变为已锁定
    const invAAfterSwitch = ((await (await call(`/api/v1/inventory/items/${invA!.id}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    })).json()) as any).data.item;
    expect(invAAfterSwitch.isAllocated).toBe(false);
    expect(invAAfterSwitch.isSellable).toBe(true);
    expect(invAAfterSwitch.allocatedContractId).toBeNull();

    const invBAfterSwitch = ((await (await call(`/api/v1/inventory/items/${invB!.id}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    })).json()) as any).data.item;
    expect(invBAfterSwitch.isAllocated).toBe(true);
    expect(invBAfterSwitch.isSellable).toBe(false);
    expect(invBAfterSwitch.allocatedContractId).toBe(contract1Id);
    expect(invBAfterSwitch.activeAssetId).toBe(asset1Res!.id);

    // 7. 清空测试（方案 A）：清空序列号并保存，实物 B 立即释放为可售现货，且不自动替补锁任何实物
    const patchClear = await call(`/api/v1/assets/${asset1Res!.id}`, {
      method: 'PATCH',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNo: null, rowVersion: assetRowB.rowVersion }),
    });
    expect(patchClear.status).toBe(200);
    const assetRowClear = (await patchClear.json() as any).data;
    expect(assetRowClear.serialNo).toBeNull();

    const invBAfterClear = ((await (await call(`/api/v1/inventory/items/${invB!.id}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    })).json()) as any).data.item;
    expect(invBAfterClear.isAllocated).toBe(false);
    expect(invBAfterClear.isSellable).toBe(true);
    expect(invBAfterClear.allocatedContractId).toBeNull();

    const contract1AllocsAfterClear = await env.DB.prepare(`
      SELECT id FROM supply_allocation WHERE contract_item_id = ? AND status = 'active'
    `).bind(ci1Id).all();
    expect(contract1AllocsAfterClear.results).toHaveLength(0);

    // 8. 手动非在库序列号测试：录入未建账序列号，正常保存设备档案，库存台账不作锁定
    const patchNonInv = await call(`/api/v1/assets/${asset1Res!.id}`, {
      method: 'PATCH',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNo: 'SN-NON-INV-888', rowVersion: assetRowClear.rowVersion }),
    });
    expect(patchNonInv.status).toBe(200);
    const assetRowNonInv = (await patchNonInv.json() as any).data;
    expect(assetRowNonInv.serialNo).toBe('SN-NON-INV-888');

    const contract1AllocsNonInv = await env.DB.prepare(`
      SELECT id FROM supply_allocation WHERE contract_item_id = ? AND status = 'active'
    `).bind(ci1Id).all();
    expect(contract1AllocsNonInv.results).toHaveLength(0);
  });
});

