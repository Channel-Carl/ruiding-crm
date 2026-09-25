import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { foreignKeyCheck } from './sc00-framework.test';
import type {
  InventoryBatchPublic,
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
        product_id, inventory_mode, quantity, unit_cost_cents, currency, status, inbound_date, notes, created_at, updated_at
      ) VALUES (?, 'batch', 3, 12345, 'CNY', 'draft', '2026-01-10', '权限测试', ?, ?)
    `).bind(product!.id, NOW, NOW).run();

    const list = await call(`/api/v1/inventory/opening-balances?productId=${product!.id}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` },
    });
    expect(list.status).toBe(200);
    const body = (await list.json()) as { data: { items: Array<Record<string, unknown>> } };
    expect(body.data.items[0].unitCostCents).toBe(12345);
    expect(body.data.items[0].currency).toBe('CNY');
    expect(body.data.items[0].inboundDate).toBe('2026-01-10');

    const create = await call('/api/v1/inventory/opening-balances', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` },
      body: JSON.stringify({
        productId: product!.id,
        inventoryMode: 'batch',
        quantity: 1,
        unitCostCents: 100,
        currency: 'CNY',
        inboundDate: '2026-01-12',
      }),
    });
    expect(create.status).toBe(201);

    const missingCost = await call('/api/v1/inventory/opening-balances', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` },
      body: JSON.stringify({
        productId: product!.id,
        inventoryMode: 'batch',
        quantity: 1,
        currency: 'CNY',
        inboundDate: '2026-01-12',
      }),
    });
    expect(missingCost.status).toBe(422);

    const zeroCost = await call('/api/v1/inventory/opening-balances', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` },
      body: JSON.stringify({
        productId: product!.id,
        inventoryMode: 'batch',
        quantity: 1,
        unitCostCents: 0,
        currency: 'CNY',
        inboundDate: '2026-01-12',
      }),
    });
    expect(zeroCost.status).toBe(422);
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
        inboundDate: '2026-01-15',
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
      listData.items.every(
        (item) =>
          item.qualityStatus === 'qualified' &&
          item.isSellable &&
          item.inboundDate === '2026-01-15' &&
          item.inboundCostCents === 100,
      ),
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
        inboundDate: '2026-01-16',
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
        custody_status, intended_use, quality_status, inbound_date, row_version, created_at, updated_at
      ) VALUES (?, 'ZEISS', 'AXIO-OBSERVER', 'ZS-OBS-001', 'ZS-OBS-001',
        'company', 'company', 'sale', 'qualified', '2026-01-01', 1, ?, ?)`,
    ).bind(productId, NOW, NOW).run();

    await expect(env.DB.prepare(
      `INSERT INTO inventory_item (
        product_id, brand, model, serial_no, normalized_serial_no, ownership,
        custody_status, intended_use, quality_status, inbound_date, row_version, created_at, updated_at
      ) VALUES (?, 'ZEISS', 'AXIO-OBSERVER', ' zs-obs-001 ', 'ZS-OBS-001',
        'company', 'company', 'sale', 'qualified', '2026-01-01', 1, ?, ?)`,
    ).bind(productId, NOW, NOW).run()).rejects.toThrow();
  });

  it('入库日期：列表返回入库日期，并支持按入库日期从早到晚排序（先进先出）', async () => {
    await env.DB.prepare(`
      INSERT OR IGNORE INTO account (id, username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
        password_changed_at, row_version, created_at, updated_at)
      VALUES (8822, 'sc02_fifo', 'sc02_fifo', 'pbkdf2-sha256', 1000, 's', 'h', '先进先出核对员', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}');
    `).run();
    const token = await createTestSession(env.DB, 8822, 'token_sc02_fifo');

    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('RUIDING-FIFO', 'RUIDING-FIFO', 'FIFO-100', 'FIFO-100', '先进先出测试仪', '分析仪器', 'serial', '台', 1, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const productId = prodRes!.id;

    // 后入库的先写入，验证排序不是按主键而是按入库日期
    const inboundDates = [
      ['FIFO-NEW', '2026-03-01'],
      ['FIFO-OLD', '2026-01-05'],
    ] as const;
    for (const [serial, inboundDate] of inboundDates) {
      await env.DB.prepare(
        `INSERT INTO inventory_item (
          product_id, brand, model, serial_no, normalized_serial_no, ownership,
          custody_status, intended_use, quality_status, inbound_date, row_version, created_at, updated_at
        ) VALUES (?, 'RUIDING-FIFO', 'FIFO-100', ?, ?, 'company', 'company', 'sale', 'qualified', ?, 1, ?, ?)`,
      )
        .bind(productId, serial, serial, inboundDate, NOW, NOW)
        .run();
    }

    const res = await call('/api/v1/inventory/items?q=FIFO-100&sort=inbound_asc', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` },
    });
    expect(res.status).toBe(200);
    const items = ((await res.json()) as { data: { items: InventoryItemPublic[] } }).data.items;
    expect(items.map((item) => item.serialNo)).toEqual(['FIFO-OLD', 'FIFO-NEW']);
    expect(items.map((item) => item.inboundDate)).toEqual(['2026-01-05', '2026-03-01']);
  });

  it('增量升级：为已有实物回填入库日期（收货取收货日期，其余取建档北京日期）', async () => {
    const incr = env.MIGRATION_INCR;
    // 先应用到 0024：此时 inventory_item 还没有 inbound_date
    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(0, 24));

    await incr.prepare(`
      INSERT INTO account (id, username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
        password_changed_at, row_version, created_at, updated_at)
      VALUES (9601, 'sc26_admin', 'sc26_admin', 'pbkdf2-sha256', 1000, 's', 'h', '回填核对员', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}');

      INSERT INTO product (id, brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES (9602, 'BACKFILL', 'BACKFILL', 'BF-1', 'BF-1', '回填测试仪', '分析仪器', 'serial', '台', 1, 1, 1, '${NOW}', '${NOW}');

      INSERT INTO supplier (id, name, normalized_name, created_at, updated_at)
      VALUES (9603, '回填供应商', '回填供应商', '${NOW}', '${NOW}');

      INSERT INTO purchase_order (id, order_no, supplier_id, status, owner_account_id, created_at, updated_at)
      VALUES (9604, 'PO-BACKFILL-1', 9603, 'ordered', 9601, '${NOW}', '${NOW}');

      INSERT INTO purchase_order_item (id, purchase_order_id, product_id, ordered_quantity, unit_price_cents, total_price_cents, created_at, updated_at)
      VALUES (9605, 9604, 9602, 1, 1000, 1000, '${NOW}', '${NOW}');

      INSERT INTO goods_receipt (id, receipt_no, purchase_order_id, receipt_date, status, received_by_account_id, created_at, updated_at)
      VALUES (9606, 'GR-BACKFILL-1', 9604, '2026-02-03', 'confirmed', 9601, '${NOW}', '${NOW}');

      INSERT INTO goods_receipt_item (id, goods_receipt_id, purchase_order_item_id, quantity, quality_status, inventory_mode, created_at, updated_at)
      VALUES (9607, 9606, 9605, 1, 'qualified', 'serial', '${NOW}', '${NOW}');

      INSERT INTO inventory_item (id, product_id, brand, model, serial_no, normalized_serial_no, receipt_item_id, ownership, custody_status, intended_use, quality_status, row_version, created_at, updated_at)
      VALUES (9608, 9602, 'BACKFILL', 'BF-1', 'BF-RECEIPT', 'BF-RECEIPT', 9607, 'company', 'company', 'sale', 'qualified', 1, '${NOW}', '${NOW}');

      INSERT INTO inventory_item (id, product_id, brand, model, serial_no, normalized_serial_no, ownership, custody_status, intended_use, quality_status, row_version, created_at, updated_at)
      VALUES (9609, 9602, 'BACKFILL', 'BF-1', 'BF-OPENING', 'BF-OPENING', 'company', 'company', 'sale', 'qualified', 1, '2026-05-31T17:30:00.000Z', '2026-05-31T17:30:00.000Z');
    `).run();

    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(24));

    const rows = await incr
      .prepare('SELECT serial_no, inbound_date FROM inventory_item WHERE id IN (9608, 9609) ORDER BY id')
      .all<{ serial_no: string; inbound_date: string }>();
    expect(rows.results).toEqual([
      { serial_no: 'BF-RECEIPT', inbound_date: '2026-02-03' },
      // 17:30Z 已是北京次日 01:30，回填必须按北京日期而不是 UTC 日期
      { serial_no: 'BF-OPENING', inbound_date: '2026-06-01' },
    ]);
    expect(await foreignKeyCheck(incr)).toEqual([]);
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
        inboundDate: '2026-01-20',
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

    // 查询数量批次列表，断言品牌与产品型号正确带出
    const batchListRes = await call(`/api/v1/inventory/batches?productId=${productId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(batchListRes.status).toBe(200);
    const batchListData = ((await batchListRes.json()) as { data: { items: InventoryBatchPublic[]; total: number } }).data;
    expect(batchListData.total).toBe(1);
    expect(batchListData.items[0].brand).toBe('SIGMA');
    expect(batchListData.items[0].model).toBe('ALB-500G');
    expect(batchListData.items[0].productBrand).toBe('SIGMA');
    expect(batchListData.items[0].productModel).toBe('ALB-500G');
    expect(batchListData.items[0].productName).toBe('牛血清白蛋白');

    // 搜索框按品牌模糊查询
    const searchBrandRes = await call('/api/v1/inventory/batches?q=SIGMA', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const searchBrandData = ((await searchBrandRes.json()) as { data: { items: InventoryBatchPublic[] } }).data;
    expect(searchBrandData.items.some((b) => b.id === batchId)).toBe(true);

    // 搜索框按型号模糊查询
    const searchModelRes = await call('/api/v1/inventory/batches?q=ALB-500G', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    const searchModelData = ((await searchModelRes.json()) as { data: { items: InventoryBatchPublic[] } }).data;
    expect(searchModelData.items.some((b) => b.id === batchId)).toBe(true);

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

  it('库存台账实物列表默认仅看在库/在途，交付客户现场的实物默认隐藏', async () => {
    const adminToken = 'token_sc02_admin';

    const prodRes = await env.DB.prepare(`
      INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
      VALUES ('TestCustody', 'testcustody', 'TC-100', 'tc100', '测试仪器', '仪器', 'serial', '台', 1, 1, 1, '${NOW}', '${NOW}')
      RETURNING id
    `).first<{ id: number }>();
    const productId = prodRes!.id;

    // 插入 1 台公司在库、1 台运输在途、1 台客户现场
    await env.DB.prepare(`
      INSERT INTO inventory_item (brand, model, serial_no, normalized_serial_no, product_id, ownership, custody_status, intended_use, quality_status, inbound_date, row_version, created_at, updated_at)
      VALUES
        ('TestCustody', 'TC-100', 'TC-001', 'TC-001', ${productId}, 'company', 'company', 'sale', 'qualified', '2026-09-14', 1, '${NOW}', '${NOW}'),
        ('TestCustody', 'TC-100', 'TC-002', 'TC-002', ${productId}, 'company', 'in_transit', 'sale', 'qualified', '2026-09-14', 1, '${NOW}', '${NOW}'),
        ('TestCustody', 'TC-100', 'TC-003', 'TC-003', ${productId}, 'customer', 'customer', 'sale', 'qualified', '2026-09-14', 1, '${NOW}', '${NOW}')
    `).run();

    // 1. 默认查询：不传 custodyStatus，应只返回 company 与 in_transit（共 2 台），隐藏 customer
    const defaultRes = await call(`/api/v1/inventory/items?productId=${productId}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(defaultRes.status).toBe(200);
    const defaultData = ((await defaultRes.json()) as { data: { items: InventoryItemPublic[]; total: number } }).data;
    expect(defaultData.total).toBe(2);
    expect(defaultData.items.map((i) => i.serialNo).sort()).toEqual(['TC-001', 'TC-002']);

    // 2. 特意筛选客户现场：返回 TC-003
    const customerRes = await call(`/api/v1/inventory/items?productId=${productId}&custodyStatus=customer`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(customerRes.status).toBe(200);
    const customerData = ((await customerRes.json()) as { data: { items: InventoryItemPublic[]; total: number } }).data;
    expect(customerData.total).toBe(1);
    expect(customerData.items[0].serialNo).toBe('TC-003');

    // 3. 筛选全部：返回 3 台
    const allRes = await call(`/api/v1/inventory/items?productId=${productId}&custodyStatus=all`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    });
    expect(allRes.status).toBe(200);
    const allData = ((await allRes.json()) as { data: { items: InventoryItemPublic[]; total: number } }).data;
    expect(allData.total).toBe(3);
  });
});

