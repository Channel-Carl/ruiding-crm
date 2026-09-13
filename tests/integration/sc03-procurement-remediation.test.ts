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

  it('没有 supply_cost:view 的采购账号只能读取非成本字段', async () => {
    const listResponse = await call('/api/v1/purchase-orders?page=1&pageSize=20&q=PO-SC03-FIX', buyerToken);
    expect(listResponse.status).toBe(200);
    const list = (await listResponse.json()) as { data: { items: Array<Record<string, unknown>> } };
    expect(list.data.items).toHaveLength(1);
    expect(list.data.items[0]).not.toHaveProperty('currency');
    expect(list.data.items[0]).not.toHaveProperty('fx_rate');
    expect(list.data.items[0]).not.toHaveProperty('total_amount_cents');

    const detailResponse = await call(`/api/v1/purchase-orders/${PO_ID}`, buyerToken);
    expect(detailResponse.status).toBe(200);
    const detail = (await detailResponse.json()) as {
      data: { order: Record<string, unknown>; items: Array<Record<string, unknown>> };
    };
    expect(detail.data.order).not.toHaveProperty('currency');
    expect(detail.data.items[0]).not.toHaveProperty('unit_price_cents');
    expect(detail.data.items[0]).not.toHaveProperty('fx_rate');

    const adminResponse = await call(`/api/v1/purchase-orders/${PO_ID}`, adminToken);
    const adminDetail = (await adminResponse.json()) as { data: { order: Record<string, unknown> } };
    expect(adminDetail.data.order).toMatchObject({ currency: 'USD', fx_rate: 712345678, total_amount_cents: 24690 });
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
    const forbiddenReverse = await call(`/api/v1/goods-receipts/${receipt!.id}/reverse`, buyerToken, {
      method: 'POST',
      body: JSON.stringify({ reason: '越权测试', rowVersion: 2, idempotencyKey: 'sc03-reverse-forbidden' }),
    });
    expect(forbiddenReverse.status).toBe(403);
  });
});
