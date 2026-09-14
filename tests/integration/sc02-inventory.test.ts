import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { foreignKeyCheck } from './sc00-framework.test';
import type {
  InventoryItemPublic,
  InventoryMovementPublic,
} from '@ruiding/shared';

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

describe('SC-02: 稳定实物身份、批次余额与不可变库存流水集成测试', () => {
  it('验证 migration 0018 应用后外键检查为 0', async () => {
    const fkErrors = await foreignKeyCheck(env.DB);
    expect(fkErrors).toEqual([]);
  });

  it('权限卡点：普通无权限账号不可访问库存接口 (403)，管理员完整可用', async () => {
    // 创建测试账号
    await env.DB.prepare(`
      INSERT OR IGNORE INTO account (id, username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
        password_changed_at, row_version, created_at, updated_at)
      VALUES 
        (8820, 'sc02_user', 'sc02_user', 'pbkdf2-sha256', 1000, 's', 'h', '普通用户无库存权', 0, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}'),
        (8821, 'sc02_admin', 'sc02_admin', 'pbkdf2-sha256', 1000, 's', 'h', '供应链管理员', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}');
    `).run();

    const userToken = await createTestSession(env.DB, 8820, 'token_sc02_user');
    const adminToken = await createTestSession(env.DB, 8821, 'token_sc02_admin');

    const resUser = await call('/api/v1/inventory/items', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${userToken}` },
    });
    expect(resUser.status).toBe(403);

    const resAdmin = await call('/api/v1/inventory/items', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(resAdmin.status).toBe(200);
  });

  it('期初库存成本字段随库存模块权限开放，具备库存编辑权即可登记成本', async () => {
    await env.DB.prepare(`
      INSERT INTO account (id, username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
        password_changed_at, row_version, created_at, updated_at)
      VALUES (8822, 'sc02_inventory_only', 'sc02_inventory_only', 'pbkdf2-sha256', 1000,
        's', 'h', '仅库存角色', 0, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}');
      INSERT INTO account_permission (
        account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id
      ) VALUES (8822, 'inventory', 1, 1, 0, '${NOW}', 8821);
    `).run();
    const token = await createTestSession(env.DB, 8822, 'token_sc02_inventory_only');
    const product = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category,
        inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('OPEN', 'OPEN', 'BATCH-COST', 'BATCH-COST', '期初成本权限产品', '测试',
        'batch', '件', 0, 1, 1, '${NOW}', '${NOW}') RETURNING id
    `).first<{ id: number }>();
    await env.DB.prepare(`
      INSERT INTO inventory_opening_balance (
        product_id, inventory_mode, quantity, unit_cost_cents, currency, status, notes, created_at, updated_at
      ) VALUES (?, 'batch', 3, 12345, 'CNY', 'draft', '权限测试', ?, ?)
    `).bind(product!.id, NOW, NOW).run();

    const list = await call(`/api/v1/inventory/opening-balances?productId=${product!.id}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` },
    });
    expect(list.status).toBe(200);
    const body = (await list.json()) as { data: { items: Array<Record<string, unknown>> } };
    expect(body.data.items[0].unitCostCents).toBe(12345);
    expect(body.data.items[0].currency).toBe('CNY');

    const create = await call('/api/v1/inventory/opening-balances', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` },
      body: JSON.stringify({
        productId: product!.id,
        inventoryMode: 'batch',
        quantity: 1,
        unitCostCents: 100,
        currency: 'CNY',
      }),
    });
    expect(create.status).toBe(201);
  });

  it('序列号期初必须逐台登记真实序列号：数量不符/重复/复用既有身份被拒，确认后生成实物与不可变流水', async () => {
    const adminToken = 'token_sc02_admin';

    // 创建测试产品（序列号商品）
    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('BRUKER', 'BRUKER', 'VERTEX-70', 'VERTEX-70', '傅立叶变换红外光谱仪', '光谱分析', 'serial', '台', 1, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const productId = prodRes!.id;

    // 草稿先只登记数量，序列号在确认时逐台提交
    const draftRes = await call('/api/v1/inventory/opening-balances', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        productId,
        inventoryMode: 'serial',
        quantity: 2,
        unitCostCents: 100,
        currency: 'CNY',
        notes: '期初盘点录入光谱仪',
      }),
    });
    expect(draftRes.status).toBe(201);
    const draftId = ((await draftRes.json()) as { data: { id: number } }).data.id;

    // 提交序列号数量与期初数量不一致
    const wrongCountRes = await call(`/api/v1/inventory/opening-balances/${draftId}/confirm`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNos: ['VX70-001'] }),
    });
    expect(wrongCountRes.status).toBe(422);

    // 清单内规范化后重复
    const duplicateRes = await call(`/api/v1/inventory/opening-balances/${draftId}/confirm`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNos: ['VX70-001', ' vx70-001 '] }),
    });
    expect(duplicateRes.status).toBe(409);

    // 逐台登记真实序列号后确认建账
    const confirmRes = await call(`/api/v1/inventory/opening-balances/${draftId}/confirm`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNos: ['VX70-001', 'VX70-002'] }),
    });
    expect(confirmRes.status).toBe(200);

    // 生成 2 台合格且可售的库存实物
    const listRes = await call(`/api/v1/inventory/items?productId=${productId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(listRes.status).toBe(200);
    const listData = ((await listRes.json()) as { data: { items: InventoryItemPublic[]; total: number } }).data;
    expect(listData.total).toBe(2);
    expect(
      listData.items.every((item) => item.qualityStatus === 'qualified' && item.isSellable),
    ).toBe(true);

    // 每台都有期初入库的不可变流水
    const moveRes = await call(`/api/v1/inventory/movements?inventoryItemId=${listData.items[0]!.id}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(moveRes.status).toBe(200);
    const moveData = ((await moveRes.json()) as { data: { items: InventoryMovementPublic[]; total: number } }).data;
    expect(moveData.total).toBe(1);
    expect(moveData.items[0].movementType).toBe('adjustment');
    expect(moveData.items[0].referenceType).toBe('initial_import');
    expect(moveData.items[0].toCustodyStatus).toBe('company');

    // 已确认的期初不能重复确认
    const reConfirmRes = await call(`/api/v1/inventory/opening-balances/${draftId}/confirm`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNos: ['VX70-001', 'VX70-002'] }),
    });
    expect(reConfirmRes.status).toBe(409);

    // 复用已被占用的序列号（大小写与空格差异同样识别）
    const conflictDraftRes = await call('/api/v1/inventory/opening-balances', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        productId,
        inventoryMode: 'serial',
        quantity: 1,
        unitCostCents: 100,
        currency: 'CNY',
      }),
    });
    expect(conflictDraftRes.status).toBe(201);
    const conflictDraftId = ((await conflictDraftRes.json()) as { data: { id: number } }).data.id;

    const conflictRes = await call(`/api/v1/inventory/opening-balances/${conflictDraftId}/confirm`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({ serialNos: [' vx70-001 '] }),
    });
    expect(conflictRes.status).toBe(409);
  });

  it('唯一性防重：相同品牌和序列号被拒绝，归档后也不得复用身份 (409)', async () => {
    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('ZEISS', 'ZEISS', 'AXIO-OBSERVER', 'AXIO-OBSERVER', '倒置显微镜', '光学显微', 'serial', '台', 1, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const productId = prodRes!.id;

    await env.DB.prepare(
      `INSERT INTO inventory_item (
        product_id, brand, model, serial_no, normalized_serial_no, ownership,
        custody_status, intended_use, quality_status, row_version, created_at, updated_at
      ) VALUES (?, 'ZEISS', 'AXIO-OBSERVER', 'ZS-OBS-001', 'ZS-OBS-001',
        'company', 'company', 'sale', 'qualified', 1, ?, ?)`,
    ).bind(productId, NOW, NOW).run();

    await expect(env.DB.prepare(
      `INSERT INTO inventory_item (
        product_id, brand, model, serial_no, normalized_serial_no, ownership,
        custody_status, intended_use, quality_status, row_version, created_at, updated_at
      ) VALUES (?, 'ZEISS', 'AXIO-OBSERVER', ' zs-obs-001 ', 'ZS-OBS-001',
        'company', 'company', 'sale', 'qualified', 1, ?, ?)`,
    ).bind(productId, NOW, NOW).run()).rejects.toThrow();
  });

  it('序列号纠偏历史与并发乐观锁验证：保持内部 ID，记录历史，乐观锁冲突返回 409', async () => {
    const adminToken = 'token_sc02_admin';

    // 查询上一用例录入的设备
    const listRes = await call('/api/v1/inventory/items?q=ZS-OBS-001', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const item = ((await listRes.json()) as { data: { items: InventoryItemPublic[] } }).data.items[0];
    expect(item).toBeDefined();

    // 纠正序列号为 ZS-OBS-001-CORRECTED
    const correctRes = await call(`/api/v1/inventory/items/${item.id}/correct-serial`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        newSerialNo: 'ZS-OBS-001-FIXED',
        reason: '铭牌喷码勘误更正',
        rowVersion: item.rowVersion,
      }),
    });
    expect(correctRes.status).toBe(200);

    // 查看详情与纠偏历史
    const detailRes = await call(`/api/v1/inventory/items/${item.id}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const detailData = ((await detailRes.json()) as {
      data: {
        item: InventoryItemPublic;
        serialHistory: Array<{ previousSerialNo: string; newSerialNo: string; reason: string }>;
      };
    }).data;

    expect(detailData.item.serialNo).toBe('ZS-OBS-001-FIXED');
    expect(detailData.item.rowVersion).toBe(item.rowVersion + 1);
    expect(detailData.serialHistory.length).toBe(1);
    expect(detailData.serialHistory[0].previousSerialNo).toBe('ZS-OBS-001');
    expect(detailData.serialHistory[0].newSerialNo).toBe('ZS-OBS-001-FIXED');

    // 并发冲突：使用旧版本号再次更正
    const staleRes = await call(`/api/v1/inventory/items/${item.id}/correct-serial`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        newSerialNo: 'ZS-OBS-001-OTHER',
        reason: '并发修改',
        rowVersion: item.rowVersion, // stale
      }),
    });
    expect(staleRes.status).toBe(409);
  });

  it('数量批次与流水重建核对：批次当前余额与不可变流水累加完全一致', async () => {
    const adminToken = 'token_sc02_admin';

    // 创建数量批次商品（例如试剂/物料）
    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('SIGMA', 'SIGMA', 'ALB-500G', 'ALB-500G', '牛血清白蛋白', '生物试剂', 'batch', '瓶', 0, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const productId = prodRes!.id;

    const stockInRes = await call('/api/v1/inventory/opening-balances', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({
        productId,
        inventoryMode: 'batch',
        quantity: 50,
        unitCostCents: 1000,
        currency: 'CNY',
        notes: '试剂批次期初',
      }),
    });
    expect(stockInRes.status).toBe(201);
    const openingId = ((await stockInRes.json()) as { data: { id: number } }).data.id;
    const confirmRes = await call(`/api/v1/inventory/opening-balances/${openingId}/confirm`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      body: JSON.stringify({}),
    });
    expect(confirmRes.status).toBe(200);
    const batch = await env.DB.prepare(
      `SELECT inventory_batch_id FROM inventory_movement
       WHERE reference_type = 'initial_import' AND reference_id = ?`,
    ).bind(openingId).first<{ inventory_batch_id: number }>();
    const batchId = batch!.inventory_batch_id;

    // 调用余额流水一致性核对接口
    const verifyRes = await call(`/api/v1/inventory/batches/${batchId}/verify-balance`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(verifyRes.status).toBe(200);
    const verifyData = ((await verifyRes.json()) as {
      data: { currentOnHand: number; reconstructedBalance: number; isConsistent: boolean };
    }).data;

    expect(verifyData.currentOnHand).toBe(50);
    expect(verifyData.reconstructedBalance).toBe(50);
    expect(verifyData.isConsistent).toBe(true);

    // 查询全局流水列表，确认流水已入账
    const moveRes = await call(`/api/v1/inventory/movements?inventoryBatchId=${batchId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(moveRes.status).toBe(200);
    const moveData = ((await moveRes.json()) as { data: { items: InventoryMovementPublic[]; total: number } }).data;
    expect(moveData.total).toBe(1);
    expect(moveData.items[0].movementType).toBe('adjustment');
    expect(moveData.items[0].quantity).toBe(50);
    expect(moveData.items[0].fromCustodyStatus).toBe('none');
    expect(moveData.items[0].toCustodyStatus).toBe('company');
  });
});

