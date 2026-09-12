import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PERMISSION_MODULES, type PricingAnalysisResult } from '@ruiding/shared';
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

async function limitedUser(
  cookie: string,
  username: string,
  permissions: Array<{ module: string; canView: boolean; canEdit: boolean; canArchive: boolean }>,
  contractFieldPermissions?: {
    canViewAmount: boolean;
    canViewActualAmount: boolean;
    canViewBuyer: boolean;
    canViewPaymentStatus: boolean;
  },
) {
  const created = await call('/api/v1/system/accounts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      username,
      displayName: username,
      temporaryPassword: 'TempPassword12',
      isAdmin: false,
    }),
  });
  expect(created.status).toBe(201);
  const createdBody = (await created.json()) as { data: { id: number; rowVersion: number } };
  await call(`/api/v1/system/accounts/${createdBody.data.id}/permissions`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      rowVersion: createdBody.data.rowVersion,
      permissions: PERMISSION_MODULES.map((moduleName) => {
        const found = permissions.find((item) => item.module === moduleName);
        return {
          module: moduleName,
          canView: found?.canView ?? false,
          canEdit: found?.canEdit ?? false,
          canArchive: found?.canArchive ?? false,
        };
      }),
      ...(contractFieldPermissions ? { contractFieldPermissions } : {}),
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password: 'TempPassword12' }),
  });
  const userCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  await call('/api/v1/auth/change-password', {
    method: 'POST',
    headers: { Cookie: userCookie },
    body: JSON.stringify({ currentPassword: 'TempPassword12', newPassword: 'ChangedPass1234' }),
  });
  return userCookie;
}

describe('pricing analysis integration', () => {
  it('enforces RBAC permissions: unauthenticated, non-contract, and no-amount users are forbidden', async () => {
    // 1. Unauthenticated -> 401
    const unauth = await call('/api/v1/pricing-analysis');
    expect(unauth.status).toBe(401);

    const admin = await adminCookie();

    // 2. User with no contract view permission -> 403
    const noContractUser = await limitedUser(admin, 'no.contract', [
      { module: 'customer_map', canView: true, canEdit: false, canArchive: false },
    ]);
    const resNoContract = await call('/api/v1/pricing-analysis', {
      headers: { Cookie: noContractUser },
    });
    expect(resNoContract.status).toBe(403);

    // 3. User with contract view BUT canViewAmount = false -> 403
    const noAmountUser = await limitedUser(
      admin,
      'no.amount',
      [{ module: 'contract', canView: true, canEdit: false, canArchive: false }],
      {
        canViewAmount: false,
        canViewActualAmount: false,
        canViewBuyer: true,
        canViewPaymentStatus: false,
      },
    );
    const resNoAmount = await call('/api/v1/pricing-analysis', {
      headers: { Cookie: noAmountUser },
    });
    expect(resNoAmount.status).toBe(403);

    // 4. Admin -> 200
    const resAdmin = await call('/api/v1/pricing-analysis', {
      headers: { Cookie: admin },
    });
    expect(resAdmin.status).toBe(200);
  });

  it('accurately calculates weighted average, median, trends, and factor breakdowns', async () => {
    const admin = await adminCookie();
    const db = env.DB;
    const now = '2026-08-25T10:00:00.000Z';

    // Insert Product
    const pRes = await db
      .prepare(
        `INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, is_active, row_version, created_at, updated_at)
         VALUES ('TruFirm', 'trufirm', 'TF-100', 'tf-100', '土壤硬度计', '土壤仪器', 1, 1, '${now}', '${now}')`,
      )
      .run();
    const productId = Number(pRes.meta.last_row_id);

    // Insert Organizations: 1 University (Beijing), 1 Enterprise (Jiangsu)
    const org1 = await db
      .prepare(
        `INSERT INTO organization_unit (type, name, normalized_name, province, city, importance, is_internal, row_version, created_at, updated_at)
         VALUES ('university', '北京大学生科院', '北京大学生科院', '北京市', '北京市', 'normal', 0, 1, '${now}', '${now}')`,
      )
      .run();
    const orgId1 = Number(org1.meta.last_row_id);

    const org2 = await db
      .prepare(
        `INSERT INTO organization_unit (type, name, normalized_name, province, city, importance, is_internal, row_version, created_at, updated_at)
         VALUES ('enterprise', '江苏某生物科技有限公司', '江苏某生物科技有限公司', '江苏省', '南京市', 'normal', 0, 1, '${now}', '${now}')`,
      )
      .run();
    const orgId2 = Number(org2.meta.last_row_id);

    const org3 = await db
      .prepare(
        `INSERT INTO organization_unit (type, name, normalized_name, province, city, importance, is_internal, row_version, created_at, updated_at)
         VALUES ('university', '北京大学环境学院', '北京大学环境学院', '北京市', '北京市', 'normal', 0, 1, '${now}', '${now}')`,
      )
      .run();
    const orgId3 = Number(org3.meta.last_row_id);

    // Contract 1: Signed 2025-03-10, 2 units @ ¥12,000 (1200000 cents) = ¥24,000
    const c1 = await db
      .prepare(
        `INSERT INTO contract (contract_no, title, status, sign_date, amount_cents, owner_account_id, created_by_account_id, row_version, created_at, updated_at)
         VALUES ('RD250310001', '北大采购合同', 'signed', '2025-03-10', 2400000, 1, 1, 1, '${now}', '${now}')`,
      )
      .run();
    const cId1 = Number(c1.meta.last_row_id);
    await db
      .prepare(
        `INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at)
         VALUES (?, ?, 'end_user', '北京大学生科院', '${now}', '${now}')`,
      )
      .bind(cId1, orgId1)
      .run();
    await db
      .prepare(
        `INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at)
         VALUES (?, ?, 'end_user', '北京大学环境学院', '${now}', '${now}')`,
      )
      .bind(cId1, orgId3)
      .run();
    await db
      .prepare(
        `INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
         VALUES (?, 1, ?, 'TruFirm', 'TF-100', '主机标配', 2, 1200000, 2400000, '${now}', '${now}')`,
      )
      .bind(cId1, productId)
      .run();

    // Contract 2: Performing 2025-05-15, 1 unit @ ¥15,000 (1500000 cents) = ¥15,000
    const c2 = await db
      .prepare(
        `INSERT INTO contract (contract_no, title, status, sign_date, amount_cents, owner_account_id, created_by_account_id, row_version, created_at, updated_at)
         VALUES ('RD250515001', '江苏企业采购合同', 'performing', '2025-05-15', 1500000, 1, 1, 1, '${now}', '${now}')`,
      )
      .run();
    const cId2 = Number(c2.meta.last_row_id);
    await db
      .prepare(
        `INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at)
         VALUES (?, ?, 'buyer', '江苏某生物科技有限公司', '${now}', '${now}')`,
      )
      .bind(cId2, orgId2)
      .run();
    await db
      .prepare(
        `INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
         VALUES (?, 1, ?, 'TruFirm', 'TF-100', '高配版', 1, 1500000, 1500000, '${now}', '${now}')`,
      )
      .bind(cId2, productId)
      .run();

    // Contract 3: Draft contract (should be EXCLUDED!)
    const c3 = await db
      .prepare(
        `INSERT INTO contract (contract_no, title, status, sign_date, amount_cents, owner_account_id, created_by_account_id, row_version, created_at, updated_at)
         VALUES ('RD250601001', '草稿合同', 'draft', '2025-06-01', 5000000, 1, 1, 1, '${now}', '${now}')`,
      )
      .run();
    const cId3 = Number(c3.meta.last_row_id);
    await db
      .prepare(
        `INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
         VALUES (?, 1, ?, 'TruFirm', 'TF-100', '草稿未定', 5, 800000, 4000000, '${now}', '${now}')`,
      )
      .bind(cId3, productId)
      .run();

    // Contract 4: 0-cent item (Free gift / accessory, should be EXCLUDED!)
    await db
      .prepare(
        `INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, created_at, updated_at)
         VALUES (?, 2, ?, 'TruFirm', 'TF-100', '附赠配件包', 1, 0, 0, '${now}', '${now}')`,
      )
      .bind(cId1, productId)
      .run();

    // Call Pricing Analysis API for this productId
    const response = await call(`/api/v1/pricing-analysis?productId=${productId}`, {
      headers: { Cookie: admin },
    });
    expect(response.status).toBe(200);

    const body = (await response.json()) as { data: PricingAnalysisResult };
    const res = body.data;

    // Summary validation:
    // Total Units: 2 (from c1) + 1 (from c2) = 3 (c3 draft excluded, 0-cent item excluded)
    expect(res.summary.totalUnits).toBe(3);
    // Total Amount: 24,000 + 15,000 = 39,000 yuan (3,900,000 cents)
    expect(res.summary.totalAmountCents).toBe(3900000);
    // Weighted Average: 3,900,000 / 3 = 1,300,000 cents (¥13,000)
    expect(res.summary.weightedAvgPriceCents).toBe(1300000);
    // Min Price: 1,200,000 cents, Max Price: 1,500,000 cents
    expect(res.summary.minPriceCents).toBe(1200000);
    expect(res.summary.maxPriceCents).toBe(1500000);
    // Latest Transaction: 2025-05-15, price 1,500,000
    expect(res.summary.latestSignDate).toBe('2025-05-15');
    expect(res.summary.latestPriceCents).toBe(1500000);
    // Contract count: 2
    expect(res.summary.contractCount).toBe(2);

    // Trend points validation:
    expect(res.trend.length).toBe(2);
    expect(res.trend[0]?.period).toBe('2025-03');
    expect(res.trend[0]?.weightedAvgPriceCents).toBe(1200000);
    expect(res.trend[0]?.totalUnits).toBe(2);
    expect(res.trend[1]?.period).toBe('2025-05');
    expect(res.trend[1]?.weightedAvgPriceCents).toBe(1500000);
    expect(res.trend[1]?.totalUnits).toBe(1);

    // Scatter points:
    expect(res.scatterPoints.length).toBe(2);

    // Factors validation:
    // By Customer Type: university has 2 units, enterprise has 1 unit
    const uniFactor = res.factors.byCustomerType.find((f) => f.key === 'university');
    expect(uniFactor?.avgPriceCents).toBe(1200000);

    // By Region: Beijing has 华北 (avg 12,000), Jiangsu has 华东 (avg 15,000)
    const huabei = res.factors.byRegion.find((f) => f.key === '华北');
    expect(huabei?.avgPriceCents).toBe(1200000);
    const huadong = res.factors.byRegion.find((f) => f.key === '华东');
    expect(huadong?.avgPriceCents).toBe(1500000);

    // By Quantity Tier: tier '1' has 1 unit @ 15000, tier '2-5' has 2 units @ 12000
    const tier1 = res.factors.byQuantityTier.find((t) => t.key === '1');
    expect(tier1?.avgPriceCents).toBe(1500000);
    const tier2_5 = res.factors.byQuantityTier.find((t) => t.key === '2-5');
    expect(tier2_5?.avgPriceCents).toBe(1200000);

    // Items list validation:
    expect(res.items.length).toBe(2);
    expect(res.total).toBe(2);
    expect(res.items.find((item) => item.contractId === cId1)?.customerPartyCount).toBe(2);
    expect(res.items.find((item) => item.contractId === cId1)?.customerName).toContain('北京大学环境学院');
    // Relative median percent is computed
    expect(res.items[0]?.relativeMedianPercent).toBeDefined();

    // Buyer mode is strict: a contract without a buyer must not fall back to its end user.
    const buyerResponse = await call(
      `/api/v1/pricing-analysis?productId=${productId}&customerRole=buyer`,
      { headers: { Cookie: admin } },
    );
    expect(buyerResponse.status).toBe(200);
    const buyerBody = (await buyerResponse.json()) as { data: PricingAnalysisResult };
    expect(buyerBody.data.total).toBe(1);
    expect(buyerBody.data.items[0]?.contractId).toBe(cId2);
    expect(buyerBody.data.items[0]?.customerRole).toBe('buyer');

    // Out-of-range pages are normalized to the final valid page.
    const finalPageResponse = await call(
      `/api/v1/pricing-analysis?productId=${productId}&page=99&pageSize=1`,
      { headers: { Cookie: admin } },
    );
    expect(finalPageResponse.status).toBe(200);
    const finalPageBody = (await finalPageResponse.json()) as { data: PricingAnalysisResult };
    expect(finalPageBody.data.page).toBe(2);
    expect(finalPageBody.data.items).toHaveLength(1);
  });

  it('rejects invalid customer types and inverted date ranges', async () => {
    const admin = await adminCookie();

    const invalidType = await call('/api/v1/pricing-analysis?customerTypes=not_a_type', {
      headers: { Cookie: admin },
    });
    expect(invalidType.status).toBe(422);

    const invertedDates = await call(
      '/api/v1/pricing-analysis?startDate=2026-09-12&endDate=2026-01-01',
      { headers: { Cookie: admin } },
    );
    expect(invertedDates.status).toBe(422);
  });
});
