import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { sha256Hex } from '../../api/src/lib/crypto';

const NOW = '2026-09-13T02:00:00.000Z';
const origin = env.APP_ORIGIN ?? 'https://preview.crm.reading.trade';
const ADMIN_ID = 8891;
const BUYER_ID = 8892;
const SUPPLIER_ID = 8891;
const PRODUCT_ID = 8891;
const PO_ID = 8891;
const PO_ITEM_ID = 8891;
let adminToken = '';
let buyerToken = '';

async function call(path: string, token: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Origin', origin);
  headers.set('Cookie', `${SESSION_COOKIE_NAME}=${token}`);
  if (init.body) headers.set('Content-Type', 'application/json');
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://preview.crm.reading.trade${path}`, { ...init, headers }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function createSession(accountId: number, rawToken: string): Promise<string> {
  const tokenHash = await sha256Hex(rawToken);
  await env.DB.prepare(
    `INSERT INTO session (account_id, token_hash, expires_at, absolute_expires_at, created_at, last_seen_at)
     VALUES (?, ?, '2026-12-31T00:00:00.000Z', '2026-12-31T00:00:00.000Z', ?, ?)`,
  ).bind(accountId, tokenHash, NOW, NOW).run();
  return rawToken;
}

describe('SC-03 整改：采购成本隔离、收货守卫与关键动作', () => {
  beforeAll(async () => {
    await env.DB.prepare(
      `INSERT INTO account (
        id, username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active,
        must_change_password, password_changed_at, row_version, created_at, updated_at
      ) VALUES
        (?, 'sc03_fix_admin', 'sc03_fix_admin', 'pbkdf2-sha256', 1000, 's', 'h', '整改管理员', 1, 1, 0, ?, 1, ?, ?),
        (?, 'sc03_fix_buyer', 'sc03_fix_buyer', 'pbkdf2-sha256', 1000, 's', 'h', '采购查看员', 0, 1, 0, ?, 1, ?, ?)`,
    ).bind(ADMIN_ID, NOW, NOW, NOW, BUYER_ID, NOW, NOW, NOW).run();
    await env.DB.prepare(
      `INSERT INTO account_permission (
        account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id
      ) VALUES (?, 'procurement', 1, 1, 0, ?, ?)`,
    ).bind(BUYER_ID, NOW, ADMIN_ID).run();
    await env.DB.prepare(
      `INSERT INTO supplier (id, name, normalized_name, is_active, row_version, created_at, updated_at)
       VALUES (?, '采购整改供应商', '采购整改供应商', 1, 1, ?, ?)`,
    ).bind(SUPPLIER_ID, NOW, NOW).run();
    await env.DB.prepare(
      `INSERT INTO product (
        id, brand, brand_normalized, model, model_normalized, name, category,
        inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at
      ) VALUES (?, 'FIX', 'FIX', 'SC03-REMEDIATION', 'SC03-REMEDIATION', '采购整改产品',
        '测试', 'serial', '台', 1, 1, 1, ?, ?)`,
    ).bind(PRODUCT_ID, NOW, NOW).run();
    await env.DB.prepare(
      `INSERT INTO purchase_order (
        id, order_no, supplier_id, currency, fx_rate, status, total_amount_cents,
        owner_account_id, order_date, row_version, created_at, updated_at
      ) VALUES (?, 'PO-SC03-FIX', ?, 'USD', 712345678, 'ordered', 24690, ?, '2026-09-13', 1, ?, ?)`,
    ).bind(PO_ID, SUPPLIER_ID, ADMIN_ID, NOW, NOW).run();
    await env.DB.prepare(
      `INSERT INTO purchase_order_item (
        id, purchase_order_id, product_id, ordered_quantity, cancelled_quantity,
        unit_price_cents, total_price_cents, currency, fx_rate, created_at, updated_at
      ) VALUES (?, ?, ?, 2, 0, 12345, 24690, 'USD', 712345678, ?, ?)`,
    ).bind(PO_ITEM_ID, PO_ID, PRODUCT_ID, NOW, NOW).run();
    adminToken = await createSession(ADMIN_ID, 'token-sc03-fix-admin');
    buyerToken = await createSession(BUYER_ID, 'token-sc03-fix-buyer');
  });

  it('采购账号正常读取采购单金额与明细价格', async () => {
    const listResponse = await call('/api/v1/purchase-orders?page=1&pageSize=20&q=PO-SC03-FIX', buyerToken);
    expect(listResponse.status).toBe(200);
    const list = (await listResponse.json()) as { data: { items: Array<Record<string, unknown>> } };
    expect(list.data.items).toHaveLength(1);
    expect(list.data.items[0].currency).toBe('USD');
    expect(list.data.items[0].total_amount_cents).toBe(24690);
    expect(list.data.items[0].product_brands).toBe('FIX');

    const detailResponse = await call(`/api/v1/purchase-orders/${PO_ID}`, buyerToken);
    expect(detailResponse.status).toBe(200);
    const detail = (await detailResponse.json()) as {
      data: { order: Record<string, unknown>; items: Array<Record<string, unknown>> };
    };
    expect(detail.data.order.currency).toBe('USD');
    expect(detail.data.order.product_brands).toBe('FIX');
    expect(detail.data.items[0].unit_price_cents).toBe(12345);

    const adminResponse = await call(`/api/v1/purchase-orders/${PO_ID}`, adminToken);
    const adminDetail = (await adminResponse.json()) as { data: { order: Record<string, unknown> } };
    expect(adminDetail.data.order).toMatchObject({ currency: 'USD', fx_rate: 712345678, total_amount_cents: 24690 });
  });

  it('采购单拒绝缺失或为零的单价，历史零成本采购单不能确认入库', async () => {
    const baseItem = { productId: PRODUCT_ID, orderedQuantity: 1 };
    for (const item of [baseItem, { ...baseItem, unitPriceCents: 0 }]) {
      const response = await call('/api/v1/purchase-orders', adminToken, {
        method: 'POST',
        body: JSON.stringify({ supplierId: SUPPLIER_ID, items: [item] }),
      });
      expect(response.status).toBe(422);
    }

    const legacyOrder = await env.DB.prepare(
      `INSERT INTO purchase_order (
        order_no, supplier_id, currency, fx_rate, status, total_amount_cents,
        owner_account_id, order_date, row_version, created_at, updated_at
      ) VALUES ('PO-SC03-ZERO-COST', ?, 'CNY', 100000000, 'ordered', 0, ?, '2026-09-13', 1, ?, ?)
      RETURNING id`,
    ).bind(SUPPLIER_ID, ADMIN_ID, NOW, NOW).first<{ id: number }>();
    const legacyItem = await env.DB.prepare(
      `INSERT INTO purchase_order_item (
        purchase_order_id, product_id, ordered_quantity, cancelled_quantity,
        unit_price_cents, total_price_cents, currency, fx_rate, created_at, updated_at
      ) VALUES (?, ?, 1, 0, 0, 0, 'CNY', 100000000, ?, ?) RETURNING id`,
    ).bind(legacyOrder!.id, PRODUCT_ID, NOW, NOW).first<{ id: number }>();
    const receiptResponse = await call('/api/v1/goods-receipts', adminToken, {
      method: 'POST',
      body: JSON.stringify({
        purchaseOrderId: legacyOrder!.id,
        receiptDate: '2026-09-13',
        idempotencyKey: 'sc03-zero-cost-receipt',
        items: [{ purchaseOrderItemId: legacyItem!.id, quantity: 1, inventoryMode: 'serial' }],
      }),
    });
    expect(receiptResponse.status).toBe(201);
    const receiptId = ((await receiptResponse.json()) as { data: { id: number } }).data.id;
    const confirmResponse = await call(`/api/v1/goods-receipts/${receiptId}/confirm`, adminToken, {
      method: 'POST',
      body: JSON.stringify({ items: [{ purchaseOrderItemId: legacyItem!.id, serialNos: ['SC03-ZERO-COST'] }] }),
    });
    expect(confirmResponse.status).toBe(422);
    const inventory = await env.DB.prepare(
      `SELECT id FROM inventory_item WHERE serial_no = 'SC03-ZERO-COST'`,
    ).first<{ id: number }>();
    expect(inventory).toBeNull();
  });

  it('创建收货校验采购明细归属、数量上限，并按幂等键复用同一收货单', async () => {
    const otherPo = await env.DB.prepare(
      `INSERT INTO purchase_order (
        order_no, supplier_id, currency, fx_rate, status, total_amount_cents,
        owner_account_id, order_date, row_version, created_at, updated_at
      ) VALUES ('PO-SC03-FIX-OTHER', ?, 'CNY', 100000000, 'ordered', 100, ?, '2026-09-13', 1, ?, ?)
      RETURNING id`,
    ).bind(SUPPLIER_ID, ADMIN_ID, NOW, NOW).first<{ id: number }>();
    const otherItem = await env.DB.prepare(
      `INSERT INTO purchase_order_item (
        purchase_order_id, product_id, ordered_quantity, cancelled_quantity,
        unit_price_cents, total_price_cents, currency, fx_rate, created_at, updated_at
      ) VALUES (?, ?, 1, 0, 100, 100, 'CNY', 100000000, ?, ?)
      RETURNING id`,
    ).bind(otherPo!.id, PRODUCT_ID, NOW, NOW).first<{ id: number }>();

    const crossDocument = await call('/api/v1/goods-receipts', adminToken, {
      method: 'POST',
      body: JSON.stringify({
        purchaseOrderId: PO_ID,
        receiptDate: '2026-09-13',
        idempotencyKey: 'sc03-cross-document',
        items: [{ purchaseOrderItemId: otherItem!.id, quantity: 1, qualityStatus: 'qualified', inventoryMode: 'serial' }],
      }),
    });
    expect(crossDocument.status).toBe(422);

    const overReceipt = await call('/api/v1/goods-receipts', adminToken, {
      method: 'POST',
      body: JSON.stringify({
        purchaseOrderId: PO_ID,
        receiptDate: '2026-09-13',
        idempotencyKey: 'sc03-over-receipt',
        items: [{ purchaseOrderItemId: PO_ITEM_ID, quantity: 3, qualityStatus: 'qualified', inventoryMode: 'serial' }],
      }),
    });
    expect(overReceipt.status).toBe(422);

    const payload = {
      purchaseOrderId: PO_ID,
      receiptDate: '2026-09-13',
      idempotencyKey: 'sc03-receipt-retry',
      items: [{ purchaseOrderItemId: PO_ITEM_ID, quantity: 1, qualityStatus: 'qualified', inventoryMode: 'serial' }],
    };
    const first = await call('/api/v1/goods-receipts', adminToken, { method: 'POST', body: JSON.stringify(payload) });
    const retry = await call('/api/v1/goods-receipts', adminToken, { method: 'POST', body: JSON.stringify(payload) });
    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    const firstData = (await first.json()) as { data: { id: number } };
    const retryData = (await retry.json()) as { data: { id: number } };
    expect(retryData.data.id).toBe(firstData.data.id);
    const count = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM goods_receipt WHERE purchase_order_id = ?`,
    ).bind(PO_ID).first<{ count: number }>();
    expect(count?.count).toBe(1);
  });

  it('收货确认失败不会留下半批库存，确认成功后普通采购账号不能冲销', async () => {
    const receipt = await env.DB.prepare(
      `SELECT id FROM goods_receipt WHERE purchase_order_id = ? ORDER BY id DESC LIMIT 1`,
    ).bind(PO_ID).first<{ id: number }>();
    const badConfirm = await call(`/api/v1/goods-receipts/${receipt!.id}/confirm`, adminToken, {
      method: 'POST',
      body: JSON.stringify({
        items: [{ purchaseOrderItemId: PO_ITEM_ID, serialNos: ['DUP-SERIAL', 'DUP-SERIAL'] }],
      }),
    });
    expect(badConfirm.status).toBe(422);
    const stockCount = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM inventory_item WHERE normalized_serial_no = 'DUP-SERIAL'`,
    ).first<{ count: number }>();
    expect(stockCount?.count).toBe(0);
    const state = await env.DB.prepare(`SELECT status FROM goods_receipt WHERE id = ?`).bind(receipt!.id).first<{ status: string }>();
    expect(state?.status).toBe('draft');

    const goodConfirm = await call(`/api/v1/goods-receipts/${receipt!.id}/confirm`, adminToken, {
      method: 'POST',
      body: JSON.stringify({ items: [{ purchaseOrderItemId: PO_ITEM_ID, serialNos: ['SC03-FIX-SERIAL'] }] }),
    });
    expect(goodConfirm.status).toBe(200);

    const poWithSerialsRes = await call(`/api/v1/purchase-orders/${PO_ID}`, adminToken);
    const poWithSerialsJson = (await poWithSerialsRes.json()) as {
      data: {
        items: Array<{ id: number; serials?: Array<{ id: number; serial_no: string }> }>;
        goodsReceipts: Array<{ id: number; serials?: Array<{ id: number; serial_no: string }> }>;
      };
    };
    expect(poWithSerialsJson.data.items[0]?.serials).toEqual(
      expect.arrayContaining([expect.objectContaining({ serial_no: 'SC03-FIX-SERIAL' })]),
    );
    expect(poWithSerialsJson.data.goodsReceipts[0]?.serials).toEqual(
      expect.arrayContaining([expect.objectContaining({ serial_no: 'SC03-FIX-SERIAL' })]),
    );

    const forbiddenReverse = await call(`/api/v1/goods-receipts/${receipt!.id}/reverse`, buyerToken, {
      method: 'POST',
      body: JSON.stringify({ reason: '越权测试', rowVersion: 2, idempotencyKey: 'sc03-reverse-forbidden' }),
    });
    expect(forbiddenReverse.status).toBe(403);
  });

  it('支持修改采购单并核算进口设备人民币价格，且守卫已收货明细不可删改超限', async () => {
    // 1. 新建进口外币采购单，不传 fxRate，验证成功创建并默认为待核算 (fx_rate=100_000_000)
    const createImportPoRes = await call('/api/v1/purchase-orders', adminToken, {
      method: 'POST',
      body: JSON.stringify({
        supplierId: SUPPLIER_ID,
        currency: 'USD',
        expectedDeliveryDate: '2026-10-01',
        items: [
          {
            productId: PRODUCT_ID,
            orderedQuantity: 2,
            unitPriceCents: 50000,
          },
        ],
      }),
    });
    expect(createImportPoRes.status).toBe(201);
    const importPoData = (await createImportPoRes.json()) as { data: { id: number } };
    const importPoId = importPoData.data.id;

    const detailBefore = await call(`/api/v1/purchase-orders/${importPoId}`, adminToken);
    const detailBeforeJson = (await detailBefore.json()) as {
      data: {
        order: { fx_rate: number; total_amount_cents: number; row_version: number };
        items: Array<{ id: number; unit_price_cents: number; fx_rate: number }>;
      };
    };
    expect(detailBeforeJson.data.order.fx_rate).toBe(100_000_000);
    expect(detailBeforeJson.data.order.total_amount_cents).toBe(100000);
    const createdItemId = detailBeforeJson.data.items[0]!.id;

    // 2. 草稿期修改采购单（修改交期、备注与价格核算）
    const updateDraftRes = await call(`/api/v1/purchase-orders/${importPoId}`, adminToken, {
      method: 'PUT',
      body: JSON.stringify({
        expectedDeliveryDate: '2026-10-15',
        remark: '修改交期与核算备注',
        rowVersion: detailBeforeJson.data.order.row_version,
        items: [
          {
            id: createdItemId,
            productId: PRODUCT_ID,
            orderedQuantity: 2,
            unitPriceCents: 50000,
            fxRate: 720_000_000,
          },
        ],
      }),
    });
    expect(updateDraftRes.status).toBe(200);

    const detailAfter = await call(`/api/v1/purchase-orders/${importPoId}`, adminToken);
    const detailAfterJson = (await detailAfter.json()) as {
      data: {
        order: { fx_rate: number; expected_delivery_date: string; row_version: number };
        items: Array<{ fx_rate: number }>;
      };
    };
    expect(detailAfterJson.data.order.fx_rate).toBe(720_000_000);
    expect(detailAfterJson.data.order.expected_delivery_date).toBe('2026-10-15');
    expect(detailAfterJson.data.items[0]!.fx_rate).toBe(720_000_000);

    // 3. 对已有收货记录的采购单 PO_ID 进行修改与守卫测试
    const poFixDetail = await call(`/api/v1/purchase-orders/${PO_ID}`, adminToken);
    const poFixJson = (await poFixDetail.json()) as {
      data: { order: { row_version: number }; items: Array<{ id: number; product_id: number; ordered_quantity: number }> };
    };
    const poFixVersion = poFixJson.data.order.row_version;

    // 守卫1：试图将已收货的产品采购数量调小至小于已收数量（1台） -> 422
    const failQtyRes = await call(`/api/v1/purchase-orders/${PO_ID}`, adminToken, {
      method: 'PUT',
      body: JSON.stringify({
        rowVersion: poFixVersion,
        items: [
          {
            id: PO_ITEM_ID,
            productId: PRODUCT_ID,
            orderedQuantity: 0,
            unitPriceCents: 12345,
          },
        ],
      }),
    });
    expect(failQtyRes.status).toBe(422);

    // 守卫2：试图删除已有收货记录的产品明细行 -> 422
    const failDeleteRes = await call(`/api/v1/purchase-orders/${PO_ID}`, adminToken, {
      method: 'PUT',
      body: JSON.stringify({
        rowVersion: poFixVersion,
        items: [
          {
            productId: PRODUCT_ID,
            orderedQuantity: 5,
            unitPriceCents: 1000,
          },
        ],
      }),
    });
    expect(failDeleteRes.status).toBe(422);

    // 守卫3：并发冲突/乐观锁版本错误 -> 409
    const conflictRes = await call(`/api/v1/purchase-orders/${PO_ID}`, adminToken, {
      method: 'PUT',
      body: JSON.stringify({
        rowVersion: 99999,
        items: [
          {
            id: PO_ITEM_ID,
            productId: PRODUCT_ID,
            orderedQuantity: 2,
            unitPriceCents: 12345,
          },
        ],
      }),
    });
    expect(conflictRes.status).toBe(409);

    // 成功修改与核算：已收货采购单更新人民币价格与汇率
    const successSettleRes = await call(`/api/v1/purchase-orders/${PO_ID}`, adminToken, {
      method: 'PUT',
      body: JSON.stringify({
        rowVersion: poFixVersion,
        items: [
          {
            id: PO_ITEM_ID,
            productId: PRODUCT_ID,
            orderedQuantity: 2,
            unitPriceCents: 12345,
            fxRate: 725_000_000,
          },
        ],
      }),
    });
    expect(successSettleRes.status).toBe(200);

    const settledDetail = await call(`/api/v1/purchase-orders/${PO_ID}`, adminToken);
    const settledJson = (await settledDetail.json()) as {
      data: { order: { fx_rate: number }; items: Array<{ fx_rate: number }> };
    };
    expect(settledJson.data.order.fx_rate).toBe(725_000_000);
    expect(settledJson.data.items[0]!.fx_rate).toBe(725_000_000);
  });
});
