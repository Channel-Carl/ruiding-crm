import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { pricingAnalysisQuerySchema, procurementCostAnalysisQuerySchema } from '@ruiding/shared';
import { PricingAnalysisService } from '../../api/src/modules/catalog/pricing-analysis.service';
import { ProcurementPricingAnalysisService } from '../../api/src/modules/catalog/procurement-pricing-analysis.service';
import { ContractMarginService } from '../../api/src/modules/contract/contract-margin.service';
import { MonthlyProfitService } from '../../api/src/modules/contract/monthly-profit.service';
import { ProfitContributionService } from '../../api/src/modules/contract/profit-contribution.service';
import { profitContributionQuerySchema } from '@ruiding/shared';

const NOW = '2026-10-22T01:00:00.000Z';
const ADMIN = 9477;
let organizationId: number;
let productId: number;
let contractId: number;
let archivedContractId: number;
async function insert(sql: string, ...values: (string | number | null)[]) {
  const row = await env.DB.prepare(`${sql} RETURNING id`)
    .bind(...values)
    .first<{ id: number }>();
  if (!row) throw new Error('测试资料创建失败');
  return row.id;
}
async function setting(key: string, value: unknown) {
  await env.DB.prepare(
    'INSERT INTO system_setting(key,value_json,description,updated_by_account_id,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at',
  )
    .bind(key, JSON.stringify(value), '隔离测试', ADMIN, NOW)
    .run();
}
describe('analysis parameter consumers retain accounting semantics', () => {
  beforeAll(async () => {
    await env.DB.prepare(
      `INSERT INTO account (id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,display_name,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at) VALUES (9477,'parameter-analysis','parameter-analysis','pbkdf2-sha256',1000,'s','h','参数分析',1,1,0,?,?,?)`,
    )
      .bind(NOW, NOW, NOW)
      .run();
    organizationId = await insert(
      `INSERT INTO organization_unit(type,name,normalized_name,created_at,updated_at) VALUES('university','参数分析客户','参数分析客户',?,?)`,
      NOW,
      NOW,
    );
    productId = await insert(
      `INSERT INTO product(brand,brand_normalized,model,model_normalized,name,category,inventory_mode,creates_customer_asset,created_at,updated_at) VALUES('测试','测试','parameter-model','parameter-model','服务产品','服务','none',0,?,?)`,
      NOW,
      NOW,
    );
    for (const [suffix, archived] of [
      ['001', false],
      ['002', true],
    ] as const) {
      const id = await insert(
        `INSERT INTO contract(contract_no,title,status,sign_date,amount_cents,actual_amount_cents,owner_account_id,created_by_account_id,archived_at,created_at,updated_at) VALUES(?,'参数分析合同','signed','2026-10-20',1000000,800000,?,?,?, ?,?)`,
        `RD260901${suffix}`,
        ADMIN,
        ADMIN,
        archived ? NOW : null,
        NOW,
        NOW,
      );
      await insert(
        `INSERT INTO contract_party(contract_id,organization_unit_id,role,name_snapshot,created_at,updated_at) VALUES(?,?,'end_user','参数分析客户',?,?)`,
        id,
        organizationId,
        NOW,
        NOW,
      );
      await insert(
        `INSERT INTO contract_item(contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at) VALUES(?,1,?,'测试','parameter-model','测试服务',1,1000000,1000000,?,?)`,
        id,
        productId,
        NOW,
        NOW,
      );
      if (archived) archivedContractId = id;
      else contractId = id;
    }
  });
  it('keeps factual samples but suppresses suggestions below the configured sample threshold', async () => {
    await setting('analysis.price_min_samples', 2);
    const service = new PricingAnalysisService(env.DB);
    const query = pricingAnalysisQuerySchema.parse({ productId });
    const first = await service.getPricingAnalysis(query);
    expect(first.sampleInfo).toEqual({
      minimumSampleSize: 2,
      observedSampleSize: 1,
      sufficient: false,
    });
    expect(first.items.map((row) => row.contractId)).toEqual([contractId]);
    expect(first.summary.suggestedMinPriceCents).toBeNull();
    const enough = await service.getPricingAnalysis({ ...query, archiveScope: 'all' });
    expect(enough.sampleInfo!.sufficient).toBe(true);
    expect(enough.items.map((row) => row.contractId)).toContain(archivedContractId);
    expect(enough.summary.suggestedMinPriceCents).not.toBeNull();
    expect(
      (await service.getPricingAnalysis({ ...query, contractStatus: 'completed' })).total,
    ).toBe(0);
  });
  it('applies sample thresholds to procurement analysis without deleting zero-sample facts', async () => {
    await setting('analysis.price_min_samples', 5);
    const report = await new ProcurementPricingAnalysisService(env.DB).getProcurementCostAnalysis(
      procurementCostAnalysisQuerySchema.parse({ productId }),
    );
    expect(report.sampleInfo).toEqual({
      minimumSampleSize: 5,
      observedSampleSize: 0,
      sufficient: false,
    });
    expect(report.total).toBe(0);
  });
  it('uses configurable trend span while preserving contract-number attribution and actual amount', async () => {
    await setting('analysis.trend_months', 3);
    const report = await new MonthlyProfitService(env.DB).get({
      month: '2026-10',
      page: 1,
      pageSize: 20,
    });
    expect(report.trend).toHaveLength(3);
    const september = report.trend.find((row) => row.month === '2026-09');
    expect(september).toBeDefined();
    const margin = await new ContractMarginService(env.DB).get(contractId);
    expect(margin.recognitionMonth).toBe('2026-09');
    expect(margin.actualAmountCents).toBe(800000);
    expect(margin.marginCents).toBe(800000);
    expect(report.items.map((row) => row.id)).not.toContain(contractId);
  });
  it('retains unknown risk for missing costs and aggregates contribution periods on the server', async () => {
    await setting('analysis.low_margin_percent', 100);
    const margin = await new ContractMarginService(env.DB).get(contractId);
    expect(margin.lowMarginRisk).toEqual({ thresholdPct: 100, belowThreshold: false });
    const pendingId = await insert(
      `INSERT INTO contract(contract_no,title,status,sign_date,amount_cents,actual_amount_cents,owner_account_id,created_by_account_id,created_at,updated_at) VALUES('RD261001991','缺成本','signed','2026-10-20',100,100,?,?,?,?)`,
      ADMIN,
      ADMIN,
      NOW,
      NOW,
    );
    expect(
      (await new ContractMarginService(env.DB).get(pendingId)).lowMarginRisk!.belowThreshold,
    ).toBeNull();
    const query = profitContributionQuerySchema.parse({
      startMonth: '2026-09',
      endMonth: '2026-10',
      granularity: 'quarter',
    });
    const report = await new ProfitContributionService(env.DB).get(query);
    expect(report.summary.monthly.map((row) => row.month)).toEqual(['2026-Q3', '2026-Q4']);
    expect(
      await env.DB.prepare('SELECT amount_cents,actual_amount_cents FROM contract WHERE id=?')
        .bind(contractId)
        .first(),
    ).toEqual({ amount_cents: 1000000, actual_amount_cents: 800000 });
  });
});
