import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { ProcurementCostAnalysisResult } from '@ruiding/shared';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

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

function cookieFrom(response: Response): string {
  const header = response.headers.get('set-cookie') ?? '';
  const match = header.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ?? '';
}

async function adminCookie(): Promise<string> {
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'root',
      displayName: '系统管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
  });
  expect(login.status).toBe(200);
  return `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
}

describe('procurement cost analysis integration', () => {
  it('enforces authentication on GET /procurement-cost-analysis', async () => {
    const unauth = await call('/api/v1/procurement-cost-analysis');
    expect(unauth.status).toBe(401);

    const admin = await adminCookie();
    const res = await call('/api/v1/procurement-cost-analysis', {
      headers: { Cookie: admin },
    });
    expect(res.status).toBe(200);
  });

  it('accurately calculates bare vs landed prices, landed cost allocation, FX rates, and aggregations', async () => {
    const admin = await adminCookie();
    const db = env.DB;
    const now = '2026-09-25T10:00:00.000Z';

    // 1. Insert Suppliers
    await db
      .prepare(
        `INSERT INTO supplier (id, name, normalized_name, created_at, updated_at)
         VALUES (901, '德国传感器制造有限公司', '德国传感器制造有限公司', ?, ?),
                (902, '美国仪器科技股份有限公司', '美国仪器科技股份有限公司', ?, ?)`,
      )
      .bind(now, now, now, now)
      .run();

    // 2. Insert Products
    await db
      .prepare(
        `INSERT INTO product (id, name, brand, brand_normalized, model, model_normalized, category, unit, is_active, created_at, updated_at)
         VALUES (911, '微量离心机', 'Eppendorf', 'eppendorf', '5424R', '5424r', 'instrument', '台', 1, ?, ?),
                (912, '高精度天平', 'Mettler', 'mettler', 'ME204', 'me204', 'instrument', '台', 1, ?, ?)`,
      )
      .bind(now, now, now, now)
      .run();

    // 3. Insert Purchase Orders
    // PO 1: 2026-08-15, ordered, supplier 901, other_cost_cents = 200000 (2000元运杂费)
    //   Item 1: product 911, qty = 2, unit_price_cents = 1000000 (10000元/台, CNY) -> total 20000元
    //   Item 2: product 912, qty = 1, unit_price_cents = 2000000 (20000元/台, CNY) -> total 20000元
    //   Total goods = 40000元. Other cost = 2000元.
    //   Allocation:
    //     Item 1 gets 50% = 1000元 (100000分) -> unit other cost = 500元 (50000分) -> landed = 10500元 (1050000分)
    //     Item 2 gets 50% = 1000元 (100000分) -> unit other cost = 1000元 (100000分) -> landed = 21000元 (2100000分)
    await db
      .prepare(
        `INSERT INTO purchase_order (
           id, order_no, supplier_id, currency, fx_rate, status, total_amount_cents,
           other_cost_cents, owner_account_id, order_date, is_direct_ship, row_version, created_at, updated_at
         ) VALUES (951, 'PO2608-01', 901, 'CNY', 100000000, 'ordered', 4200000, 200000, 1, '2026-08-15', 0, 1, ?, ?)`,
      )
      .bind(now, now)
      .run();

    await db
      .prepare(
        `INSERT INTO purchase_order_item (
           id, purchase_order_id, product_id, ordered_quantity, cancelled_quantity,
           unit_price_cents, total_price_cents, currency, fx_rate, created_at, updated_at
         ) VALUES
           (961, 951, 911, 2, 0, 1000000, 2000000, 'CNY', 100000000, ?, ?),
           (962, 951, 912, 1, 0, 2000000, 2000000, 'CNY', 100000000, ?, ?)`,
      )
      .bind(now, now, now, now)
      .run();

    // PO 2: 2026-09-10, closed, supplier 902, USD, fxRate = 720000000 (7.2), other_cost_cents = 100000 (1000元杂费)
    //   Item 1: product 911, qty = 3, original unit_price_cents = 150000 ($1,500)
    //   Bare unit price RMB = 1500 * 7.2 = 10800元 (1080000分)
    //   Total goods RMB = 3 * 10800 = 32400元 (3240000分)
    //   Other cost = 1000元 (100000分)
    //   Allocation: 1000元 / 3台 = 333元 (33333分) -> landed = 11133元 (1113333分)
    await db
      .prepare(
        `INSERT INTO purchase_order (
           id, order_no, supplier_id, currency, fx_rate, status, total_amount_cents,
           other_cost_cents, owner_account_id, order_date, is_direct_ship, row_version, created_at, updated_at
         ) VALUES (952, 'PO2609-02', 902, 'USD', 720000000, 'closed', 3340000, 100000, 1, '2026-09-10', 0, 1, ?, ?)`,
      )
      .bind(now, now)
      .run();

    await db
      .prepare(
        `INSERT INTO purchase_order_item (
           id, purchase_order_id, product_id, ordered_quantity, cancelled_quantity,
           unit_price_cents, total_price_cents, currency, fx_rate, created_at, updated_at
         ) VALUES
           (963, 952, 911, 3, 0, 150000, 450000, 'USD', 720000000, ?, ?)`,
      )
      .bind(now, now)
      .run();

    // PO 3 (Draft - must be EXCLUDED)
    await db
      .prepare(
        `INSERT INTO purchase_order (
           id, order_no, supplier_id, currency, fx_rate, status, total_amount_cents,
           other_cost_cents, owner_account_id, order_date, is_direct_ship, row_version, created_at, updated_at
         ) VALUES (953, 'PO-DRAFT', 901, 'CNY', 100000000, 'draft', 1000000, 0, 1, '2026-09-20', 0, 1, ?, ?)`,
      )
      .bind(now, now)
      .run();

    await db
      .prepare(
        `INSERT INTO purchase_order_item (
           id, purchase_order_id, product_id, ordered_quantity, cancelled_quantity,
           unit_price_cents, total_price_cents, currency, fx_rate, created_at, updated_at
         ) VALUES (964, 953, 911, 1, 0, 500000, 500000, 'CNY', 100000000, ?, ?)`,
      )
      .bind(now, now)
      .run();

    // 4. Query all procurement cost analysis
    const resAll = await call('/api/v1/procurement-cost-analysis', {
      headers: { Cookie: admin },
    });
    expect(resAll.status).toBe(200);
    const bodyAll = (await resAll.json()) as { data: ProcurementCostAnalysisResult };
    const dataAll = bodyAll.data;

    // Draft excluded: only 2 POs, 3 items (2 in PO1, 1 in PO2)
    expect(dataAll.summary.orderCount).toBe(2);
    expect(dataAll.items.length).toBe(3);
    // Total units: (2 + 1) + 3 = 6
    expect(dataAll.summary.totalUnits).toBe(6);

    // 5. Query specifically for Product 911 (微量离心机)
    // PO 1 item 961: 2 units, bare 1000000, landed 1050000, bare total 2000000, landed total 2100000
    // PO 2 item 963: 3 units, bare 1080000, landed 1113333, bare total 3240000, landed total 3340000
    const res911 = await call('/api/v1/procurement-cost-analysis?productId=911', {
      headers: { Cookie: admin },
    });
    expect(res911.status).toBe(200);
    const body911 = (await res911.json()) as { data: ProcurementCostAnalysisResult };
    const data911 = body911.data;

    expect(data911.total).toBe(2);
    expect(data911.summary.totalUnits).toBe(5);
    // Bare total: 2000000 + 3240000 = 5240000
    expect(data911.summary.totalBareAmountCents).toBe(5240000);
    // Landed total: 2100000 + 3340000 = 5440000
    expect(data911.summary.totalLandedAmountCents).toBe(5440000);
    // Other cost: 200000
    expect(data911.summary.totalOtherCostCents).toBe(200000);
    // Weighted avg bare: 5240000 / 5 = 1048000
    expect(data911.summary.weightedAvgBarePriceCents).toBe(1048000);
    // Weighted avg landed: 5440000 / 5 = 1088000
    expect(data911.summary.weightedAvgLandedPriceCents).toBe(1088000);

    // Min & Max
    expect(data911.summary.minBarePriceCents).toBe(1000000);
    expect(data911.summary.maxBarePriceCents).toBe(1080000);
    expect(data911.summary.minLandedPriceCents).toBe(1050000);
    expect(data911.summary.maxLandedPriceCents).toBe(1113333);

    // Latest order is PO2 (2026-09-10)
    expect(data911.summary.latestBarePriceCents).toBe(1080000);
    expect(data911.summary.latestLandedPriceCents).toBe(1113333);
    expect(data911.summary.latestOrderDate).toBe('2026-09-10');
    expect(data911.summary.latestOrderId).toBe(952);

    // Trend points: 2 months (2026-08 and 2026-09)
    expect(data911.trend.length).toBe(2);
    expect(data911.trend[0]!.period).toBe('2026-08');
    expect(data911.trend[0]!.avgBarePriceCents).toBe(1000000);
    expect(data911.trend[0]!.avgLandedPriceCents).toBe(1050000);
    expect(data911.trend[1]!.period).toBe('2026-09');
    expect(data911.trend[1]!.avgBarePriceCents).toBe(1080000);
    expect(data911.trend[1]!.avgLandedPriceCents).toBe(1113333);

    // Factors: bySupplier has 2 suppliers
    expect(data911.factors.bySupplier.length).toBe(2);
    // Factors: byQuantityTier has tier_2_5 (both 2 units and 3 units fall in tier 2-5)
    expect(data911.factors.byQuantityTier.length).toBe(1);
    expect(data911.factors.byQuantityTier[0]!.key).toBe('tier_2_5');

    // 6. Test keyword search
    const resSearch = await call('/api/v1/procurement-cost-analysis?q=PO2608', {
      headers: { Cookie: admin },
    });
    expect(resSearch.status).toBe(200);
    const bodySearch = (await resSearch.json()) as { data: ProcurementCostAnalysisResult };
    expect(bodySearch.data.summary.orderCount).toBe(1);
    expect(bodySearch.data.items[0]!.orderNo).toBe('PO2608-01');
  });
});
