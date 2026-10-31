import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { profitContributionQuerySchema, type ProfitContribution } from '@ruiding/shared';
import worker from '../../api/src/index';
import { ProfitContributionService } from '../../api/src/modules/contract/profit-contribution.service';
import { ContractMarginService } from '../../api/src/modules/contract/contract-margin.service';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { sha256Hex } from '../../api/src/lib/crypto';

const NOW = '2026-10-01T00:00:00.000Z';
const ADMIN = 9730;
const READER = 9731;
const DENIED = 9732;
let seq = 0;
let contractId: number;
let productA: number;
let productB: number;
let firstItem: number;
let organizationId: number;
async function insert(sql: string, ...params: (string | number | null)[]) {
  const row = await env.DB.prepare(`${sql} RETURNING id`)
    .bind(...params)
    .first<{ id: number }>();
  if (!row) throw new Error('测试资料未创建');
  return row.id;
}
const query = (extra: Record<string, unknown> = {}) =>
  profitContributionQuerySchema.parse({ startMonth: '2026-10', endMonth: '2026-10', ...extra });
async function product(brand: string, mode = 'batch') {
  const model = `PC-M${++seq}`;
  return insert(
    `INSERT INTO product (brand,brand_normalized,model,model_normalized,name,category,inventory_mode,creates_customer_asset,created_at,updated_at)
    VALUES (?,?,?,?,'贡献测试','测试',?,1,?,?)`,
    brand,
    brand.toLowerCase(),
    model,
    model.toLowerCase(),
    mode,
    NOW,
    NOW,
  );
}
async function contract(number: string, status = 'performing') {
  return insert(
    `INSERT INTO contract (contract_no,title,status,amount_cents,actual_amount_cents,owner_account_id,created_by_account_id,sign_date,created_at,updated_at)
    VALUES (?,'贡献测试',?,999999,1234,?,?,'2026-09-01',?,?)`,
    number,
    status,
    ADMIN,
    ADMIN,
    NOW,
    NOW,
  );
}
async function item(
  id: number,
  productId: number,
  quantity: number,
  price: number,
  position: number,
) {
  return insert(
    `INSERT INTO contract_item (contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at)
    SELECT ?,?,id,brand,model,'测试',?,?,?, ?,? FROM product WHERE id=?`,
    id,
    position,
    quantity,
    price,
    quantity * price,
    NOW,
    NOW,
    productId,
  );
}
async function batch(productId: number, cost: number, ownership = 'company') {
  return insert(
    `INSERT INTO inventory_batch (batch_no,product_id,on_hand_quantity,inbound_cost_cents,inbound_date,ownership,created_at,updated_at)
    VALUES (?,?,10,?,'2026-09-15',?,?,?)`,
    `PC-B${++seq}`,
    productId,
    cost,
    ownership,
    NOW,
    NOW,
  );
}
async function allocate(itemId: number, batchId: number, quantity: number) {
  return insert(
    `INSERT INTO supply_allocation (contract_item_id,allocation_source_type,inventory_batch_id,allocated_quantity,status,created_at,updated_at)
    VALUES (?,'on_hand_batch',?,?,'active',?,?)`,
    itemId,
    batchId,
    quantity,
    NOW,
    NOW,
  );
}
async function asset(productId: number, itemId: number | null, source = 'our_contract') {
  return insert(
    `INSERT INTO asset (source_type,contract_item_id,product_id,brand,brand_normalized,model,model_normalized,owner_organization_unit_id,installed_organization_unit_id,created_at,updated_at)
    SELECT ?,?,id,brand,brand_normalized,model,model_normalized,?,?,?,? FROM product WHERE id=?`,
    source,
    itemId,
    organizationId,
    organizationId,
    NOW,
    NOW,
    productId,
  );
}
async function service(assetIds: number[], type = 'repair', status = 'new', date = NOW) {
  const id = await insert(
    `INSERT INTO service_case (case_no,asset_id,type,status,subject,problem_description,owner_account_id,reported_at,actual_fee_cents,cancel_reason,created_at,updated_at)
    VALUES (?,?,?,?,'贡献维修','测试',?,?,999999,?,?,?)`,
    `SV261001${String(++seq).padStart(3, '0')}`,
    assetIds[0]!,
    type,
    status,
    ADMIN,
    date,
    status === 'cancelled' ? '取消' : null,
    NOW,
    NOW,
  );
  for (const [index, assetId] of assetIds.entries())
    await env.DB.prepare(
      `INSERT INTO service_case_asset (service_case_id,asset_id,seq_no,created_at) VALUES (?,?,?,?)`,
    )
      .bind(id, assetId, index + 1, NOW)
      .run();
  return id;
}
async function request(suffix: string, accountId?: number) {
  const ctx = createExecutionContext();
  const result = await worker.fetch(
    new Request(`https://preview.crm.reading.trade/api/v1/profit-contribution${suffix}`, {
      headers: accountId ? { Cookie: `${SESSION_COOKIE_NAME}=pc-token-${accountId}` } : {},
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return result;
}

describe('品牌与单品贡献：共同成本、成交价、独立聚合和权限', () => {
  beforeAll(async () => {
    for (const id of [ADMIN, READER, DENIED]) {
      await env.DB.prepare(
        `INSERT INTO account (id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,display_name,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at)
        VALUES (?,?,?,'pbkdf2-sha256',1000,'s','h','贡献测试',?,1,0,?,?,?)`,
      )
        .bind(id, `pc-${id}`, `pc-${id}`, id === ADMIN ? 1 : 0, NOW, NOW, NOW)
        .run();
      await env.DB.prepare(
        `INSERT INTO session (account_id,token_hash,expires_at,absolute_expires_at,created_at,last_seen_at)
        VALUES (?,?,'2028-01-01T00:00:00Z','2028-01-01T00:00:00Z',?,?)`,
      )
        .bind(id, await sha256Hex(`pc-token-${id}`), NOW, NOW)
        .run();
    }
    await env.DB.prepare(
      `INSERT INTO account_permission (account_id,module,can_view,updated_at,updated_by_account_id) VALUES (?,'monthly_profit',1,?,?)`,
    )
      .bind(READER, NOW, ADMIN)
      .run();
    organizationId = await insert(
      `INSERT INTO organization_unit (type,name,normalized_name,created_at,updated_at) VALUES ('university','贡献测试机构','贡献测试机构',?,?)`,
      NOW,
      NOW,
    );
    productA = await product('PC-A');
    productB = await product('PC-B');
    const productA2 = await product('PC-A', 'none');
    const loss = await product('PC-C');
    const pending = await product('PC-D');
    contractId = await contract('RD261001901');
    firstItem = await item(contractId, productA, 1, 10000, 1);
    const secondA = await item(contractId, productA, 1, 12000, 2);
    const itemB = await item(contractId, productB, 2, 5000, 3);
    const batchA = await batch(productA, 4000);
    await allocate(firstItem, batchA, 1);
    await allocate(secondA, batchA, 1);
    await allocate(itemB, await batch(productB, 3500), 2);
    await item(await contract('RD261001902'), productA2, 1, 1000, 1);
    await allocate(
      await item(await contract('RD261001903'), loss, 1, 1000, 1),
      await batch(loss, 2000),
      1,
    );
    await item(await contract('RD261001904'), pending, 1, 2000, 1);
    await item(await contract('RD260901905'), productA, 1, 777777, 1); // 签署日期在 9 月，合同号决定归期。
    await item(await contract('RD261001906', 'draft'), productA, 1, 888888, 1);
    await batch(productA, 990000, 'customer'); // 客户所有不能计入公司资金占用。
    const assetA = await asset(productA, firstItem);
    const assetB = await asset(productB, itemB);
    const assetA2 = await asset(productA, secondA);
    await service([assetA, assetA2, assetB]);
    await service([assetA]);
    await service([assetA], 'calibration');
    await service([assetA], 'repair', 'cancelled');
    await service([assetA], 'repair', 'new', '2026-09-01T00:00:00Z');
    await service([await asset(productA, null, 'competitor')]);
    await service([await asset(productA, null, 'customer_reported')]);
  });

  it('按成交单价乘数量计算，品牌/产品合计守恒，且不随合同实际总额分摊', async () => {
    const result = await new ProfitContributionService(env.DB).get(query());
    const a = result.groups.find((row) => row.label === 'PC-A')!;
    const b = result.groups.find((row) => row.label === 'PC-B')!;
    expect(a).toMatchObject({
      salesCents: 23000,
      procurementCostCents: 8000,
      marginCents: 15000,
      contractCount: 2,
    });
    expect(b).toMatchObject({ salesCents: 10000, procurementCostCents: 7000, marginCents: 3000 });
    expect(result.summary).toMatchObject({
      salesCents: 36000,
      knownMarginCents: 17000,
      marginCents: null,
      pendingContractCount: 1,
    });
    expect(result.summary.monthly).toHaveLength(1);
    expect(result.groups.find((row) => row.label === 'PC-C')!.category).toBe('loss');
    expect(result.groups.find((row) => row.pendingContractCount > 0)!.category).toBe(
      'pending_cost',
    );
    expect(result.summary.monthly[0]).toMatchObject({
      month: '2026-10',
      salesCents: 36000,
    });
    expect(a.monthly[0]).toMatchObject({
      month: '2026-10',
      salesCents: 23000,
      marginCents: 15000,
    });
    const products = await new ProfitContributionService(env.DB).get(
      query({ dimension: 'product' }),
    );
    expect(products.groups.reduce((value, row) => value + row.salesCents, 0)).toBe(36000);
    expect(products.groups.find((row) => row.productId === productA)).toMatchObject({
      salesCents: 22000,
      procurementCostCents: 8000,
    });
    expect((await new ContractMarginService(env.DB).get(contractId)).marginCents).toBe(
      1234 - 15000,
    );
  });

  it('维修按工单及设备去重，覆盖无合同及第三方设备，排除校准、取消及其他期间', async () => {
    const result = await new ProfitContributionService(env.DB).get(query());
    expect(result.summary).toMatchObject({
      repairCaseCount: 4,
      repairAssetCount: 5,
      repeatRepairAssetCount: 1,
    });
    expect(result.groups.find((row) => row.label === 'PC-A')).toMatchObject({
      repairCaseCount: 4,
      repairAssetCount: 4,
      repeatRepairAssetCount: 1,
    });
    expect(result.groups.find((row) => row.label === 'PC-B')).toMatchObject({
      repairCaseCount: 1,
      repairAssetCount: 1,
    });
  });

  it('切换售后消耗只影响贡献，缺支出不冒用收费，也不阻塞基础毛利', async () => {
    const result = await new ProfitContributionService(env.DB).get(
      query({ includeAfterSales: 'true' }),
    );
    expect(result.groups.find((row) => row.label === 'PC-A')).toMatchObject({
      salesCents: 23000,
      marginCents: 15000,
      afterSalesCostCents: null,
      contributionCents: null,
    });
    expect(result.groups.find((row) => row.label === 'PC-C')).toMatchObject({
      marginCents: -1000,
      contributionCents: -1000,
      afterSalesCostCents: 0,
    });
  });

  it('库存与销售、维修独立聚合，仅计公司销售库存；缺成本保持未知', async () => {
    const result = await new ProfitContributionService(env.DB).get(query());
    expect(result.groups.find((row) => row.label === 'PC-A')).toMatchObject({
      inventoryQuantity: 10,
      inventoryValueCents: 40000,
    });
    const pendingStock = await product('PC-StockOnly');
    await batch(pendingStock, 0);
    const next = await new ProfitContributionService(env.DB).get(query({ q: 'PC-StockOnly' }));
    expect(next.groups[0]).toMatchObject({
      salesCents: 0,
      inventoryValueCents: null,
      pendingInventoryQuantity: 10,
    });
  });

  it('搜索总体与分页一致，明细同合同同产品成本只记一次', async () => {
    const result = await new ProfitContributionService(env.DB).get(
      query({ q: 'PC-A', pageSize: 1, dimension: 'product' }),
    );
    expect(result.total).toBe(2);
    expect(result.items).toHaveLength(1);
    expect(result.groups).toHaveLength(2);
    const details = await new ProfitContributionService(env.DB).details(
      query({ groupKey: 'brand:pc-a' }),
    );
    expect(details.items.reduce((sum, row) => sum + (row.productCostCents ?? 0), 0)).toBe(8000);
    expect(details.items.filter((row) => row.costOwner)).toHaveLength(2);
  });

  it('匿名/未授权拒绝；月报查看权限可读，库存/售后缺权限不泄露；撤销权限立即生效', async () => {
    const suffix = '?startMonth=2026-10&endMonth=2026-10';
    expect((await request(suffix)).status).toBe(401);
    expect((await request(suffix, DENIED)).status).toBe(403);
    for (const invalid of ['highSalesCents=0', 'highSalesCents=1.1', 'highMarginRatePct=101']) {
      expect((await request(`${suffix}&${invalid}`, ADMIN)).status).toBe(422);
      expect(
        (await request(`/details${suffix}&groupKey=brand:pc-b&${invalid}`, ADMIN)).status,
      ).toBe(422);
    }
    const response = await request(suffix, READER);
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as { data: ProfitContribution };
    expect(data.visibility).toEqual({ inventory: false, repairs: false });
    expect(
      data.groups.every((row) => row.inventoryValueCents === null && row.repairCaseCount === null),
    ).toBe(true);
    expect((await request(`${suffix}&includeAfterSales=true`, READER)).status).toBe(403);
    await env.DB.prepare(
      `UPDATE account_permission SET can_view=0 WHERE account_id=? AND module='monthly_profit'`,
    )
      .bind(READER)
      .run();
    expect((await request(suffix, READER)).status).toBe(403);
  });

  it('归档不等于取消，沿用月报纳入合法状态的历史合同', async () => {
    const productId = await product('PC-Archived', 'none');
    const id = await contract('RD271001920');
    await item(id, productId, 1, 900, 1);
    await env.DB.prepare('UPDATE contract SET archived_at=?,archived_by_account_id=? WHERE id=?')
      .bind(NOW, ADMIN, id)
      .run();
    const report = await new ProfitContributionService(env.DB).get(
      query({ startMonth: '2027-10', endMonth: '2027-10', q: 'PC-Archived' }),
    );
    expect(report.groups[0]).toMatchObject({ salesCents: 900, marginCents: 900, contractCount: 1 });
  });

  it('经营分类不随搜索改变；可用库存排除锁库且短期间不报半年无成交', async () => {
    const full = await new ProfitContributionService(env.DB).get(query());
    const filtered = await new ProfitContributionService(env.DB).get(query({ q: 'PC-B' }));
    expect(filtered.groups[0]!.category).toBe(
      full.groups.find((row) => row.label === 'PC-B')!.category,
    );
    expect(full.groups.every((row) => !('abcClass' in row))).toBe(true);
    const target = full.groups.find((row) => row.label === 'PC-B')!;
    const changed = await new ProfitContributionService(env.DB).get(
      query({
        q: 'PC-B',
        highSalesCents: target.salesCents,
        highMarginRatePct: target.marginRatePct,
      }),
    );
    expect(changed.groups[0]!.category).toBe('high_sales_high_margin');
    const below = await new ProfitContributionService(env.DB).get(
      query({
        q: 'PC-B',
        highSalesCents: target.salesCents + 1,
        highMarginRatePct: target.marginRatePct! + 1,
      }),
    );
    expect(below.groups[0]!.category).toBe('low_sales_low_margin');
    const productId = await product('PC-AgeOnly');
    const batchId = await batch(productId, 500);
    await env.DB.prepare(
      "UPDATE inventory_batch SET allocated_quantity=4,inbound_date='2025-01-01' WHERE id=?",
    )
      .bind(batchId)
      .run();
    const report = await new ProfitContributionService(env.DB).get(
      query({ startMonth: '2026-01', endMonth: '2026-09', q: 'PC-AgeOnly' }),
    );
    expect(report.groups[0]).toMatchObject({
      availableInventoryQuantity: 6,
      availableInventoryValueCents: 3000,
      category: 'no_sales',
      clues: ['长库龄无成交'],
    });
    const short = await new ProfitContributionService(env.DB).get(query({ q: 'PC-AgeOnly' }));
    expect(short.groups[0]!.clues).toEqual([]);
    await env.DB.prepare('UPDATE inventory_batch SET allocated_quantity=10 WHERE id=?')
      .bind(batchId)
      .run();
    const locked = await new ProfitContributionService(env.DB).get(
      query({ startMonth: '2026-01', endMonth: '2026-09', q: 'PC-AgeOnly' }),
    );
    expect(locked.groups[0]).toMatchObject({
      availableInventoryQuantity: 0,
      availableInventoryValueCents: 0,
      clues: [],
    });
  });

  it('维修阈值由服务端计算，无售后权限不泄露线索', async () => {
    const report = await new ProfitContributionService(env.DB).get(query({ repairCount: 2 }));
    expect(report.groups.find((row) => row.label === 'PC-A')!.clues).toContain('维修频次偏高');
    const restricted = await new ProfitContributionService(env.DB).get(query({ repairCount: 1 }), {
      inventory: false,
      repairs: false,
    });
    expect(
      restricted.groups.every(
        (row) => row.clues.length === 0 && row.availableInventoryQuantity === null,
      ),
    ).toBe(true);
    expect(
      profitContributionQuerySchema.safeParse({
        startMonth: '2026-01',
        endMonth: '2026-09',
        repairCount: 0,
      }).success,
    ).toBe(false);
  });

  it('无合同客户报修计入同期和去年同期，权限不变', async () => {
    const productId = await product('PC-ReportedRepair');
    const assetId = await asset(productId, null, 'customer_reported');
    await service([assetId], 'repair', 'new', '2026-07-01T00:00:00Z');
    await service([assetId], 'repair', 'new', '2025-07-01T00:00:00Z');
    const report = await new ProfitContributionService(env.DB).get(
      query({ startMonth: '2026-07', endMonth: '2026-07', q: 'PC-ReportedRepair', repairCount: 1 }),
    );
    expect(report.summary.repairYoYPct).toBe(0);
    expect(report.groups[0]).toMatchObject({ repairCaseCount: 1, clues: ['维修频次偏高'] });
    const hidden = await new ProfitContributionService(env.DB).get(
      query({ startMonth: '2026-07', endMonth: '2026-07', q: 'PC-ReportedRepair', repairCount: 1 }),
      { inventory: false, repairs: false },
    );
    expect(hidden.summary.repairYoYPct).toBeNull();
    expect(hidden.groups).toEqual([]);
  });

  it('校验月份、维度、开关和分页，不接受反向期间或注入枚举', async () => {
    for (const extra of [
      '&dimension=category',
      '&includeAfterSales=1',
      '&pageSize=1000',
      '&page=-1',
    ]) {
      expect((await request(`?startMonth=2026-10&endMonth=2026-10${extra}`, ADMIN)).status).toBe(
        422,
      );
    }
    expect((await request('?startMonth=2026-12&endMonth=2026-01', ADMIN)).status).toBe(422);
  });
});
