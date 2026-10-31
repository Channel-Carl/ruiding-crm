import { describe, expect, it } from 'vitest';
import type { MonthlyProfitTrendPoint } from '@ruiding/shared';
import type { ContractMarginBreakdown } from '../../api/src/modules/contract/contract-margin.service';
import {
  monthlyProfitSignals,
  decomposeMonthlyProfit,
} from '../../api/src/modules/contract/monthly-profit-analysis';
function point(
  month: string,
  sales = 10000,
  margin: number | null = 5000,
): MonthlyProfitTrendPoint {
  return {
    month,
    expenseStatus: 'confirmed',
    summary: {
      contractCount: 1,
      pendingCostCount: margin === null ? 1 : 0,
      actualAmountCents: sales,
      procurementCostCents: margin === null ? null : sales - margin,
      knownMarginCents: margin ?? 0,
      marginCents: margin,
      expenseCents: 1000,
      profitCents: margin === null ? null : margin - 1000,
    },
  };
}
function history() {
  return Array.from({ length: 7 }, (_, i) => point(`2026-${String(i + 3).padStart(2, '0')}`));
}
function breakdown(
  month: string,
  q: number,
  price: number,
  cost: number,
  actual = q * price,
  description = '标准配置',
): ContractMarginBreakdown {
  return {
    margin: {
      actualAmountCents: actual,
      recognitionMonth: month,
      marginCents: actual - cost,
    } as ContractMarginBreakdown['margin'],
    items: [
      {
        product_id: 1,
        brand_snapshot: '品牌',
        model_snapshot: '型号',
        description,
        quantity: q,
        unit_price_cents: price,
      },
    ] as ContractMarginBreakdown['items'],
    productCosts: new Map([[1, cost]]),
  };
}
describe('月报经营线索', () => {
  it('综合比率按金额加权，收入涨但毛利降独立提示', () => {
    const rows = history();
    rows[6] = point('2026-09', 20000, 4000);
    const result = monthlyProfitSignals(rows, '2026-10-30', '2026-03');
    expect(result.expenseCoverageRatio).toBe(4);
    expect(result.previousSixMonthsRatePct).toBe(50);
    expect(result.clues).toEqual(['销售额增长，但毛利总额下降']);
  });
  it('毛利增长但加权率下降超过10个百分点', () => {
    const rows = history();
    rows[6] = point('2026-09', 30000, 9000);
    expect(monthlyProfitSignals(rows, '2026-10-30', '2026-03').clues).toHaveLength(1);
    expect(monthlyProfitSignals(rows, '2026-10-30', '2026-04').clues).toEqual([]);
  });
  it('当前未结束月份、成本未知和未确认费用保护', () => {
    const rows = history();
    rows[6] = point('2026-09', 30000, 4000);
    expect(monthlyProfitSignals(rows, '2026-09-30', '2026-03').clues).toEqual([]);
    rows[6] = point('2026-09', 30000, null);
    expect(monthlyProfitSignals(rows, '2026-10-30', '2026-03').clues).toEqual([]);
    expect(monthlyProfitSignals(rows, '2026-10-30', '2026-03').expenseCoverageRatio).toBeNull();
    rows[6] = point('2026-09');
    rows[6]!.expenseStatus = 'draft';
    expect(monthlyProfitSignals(rows, '2026-10-30', '2026-03').expenseCoverageRatio).toBeNull();
  });
  it('记录覆盖内零业务月份不被当成历史缺失，零费用不除零', () => {
    const rows = history();
    rows[0] = point('2026-03', 0, 0);
    rows[0]!.summary.contractCount = 0;
    rows[6]!.summary.expenseCents = 0;
    const result = monthlyProfitSignals(rows, '2026-10-30', '2026-02');
    expect(result.previousSixMonthsRatePct).toBe(50);
    expect(result.expenseCoverageRatio).toBeNull();
  });
});
describe('量价成本拆解及对平', () => {
  it('按实际本期量加权价格差异，单独列采购成本和合同差额', () => {
    const result = decomposeMonthlyProfit(
      '2026-09',
      '2026-08',
      [breakdown('2026-08', 2, 1000, 1000), breakdown('2026-09', 3, 1200, 1800, 4000)],
      '2026-10-30',
    );
    expect(result.items[0]).toMatchObject({
      priceEffectCents: 600,
      quantityEffectCents: 1000,
      costEffectCents: 300,
    });
    expect(result.currentReconciliationCents).toBe(400);
    expect(result.salesChangeCents).toBe(2000);
    expect(result.explainedSalesChangeCents).toBe(2000);
  });
  it('不同配置和非标进入组合变化，不分摊成本', () => {
    const result = decomposeMonthlyProfit(
      '2026-09',
      '2026-08',
      [breakdown('2026-08', 2, 1000, 1000), breakdown('2026-09', 3, 1200, 1800, 3600, '定制配置')],
      '2026-10-30',
    );
    expect(result.items).toEqual([]);
    expect(result.mixEffectCents).toBe(1600);
    expect(result.explainedSalesChangeCents).toBe(result.salesChangeCents);
  });
  it('缺成本或未完月份暂停拆解，金额仍守恒', () => {
    const rows = [breakdown('2026-08', 2, 1000, 1000), breakdown('2026-09', 3, 1200, 1800)];
    rows[1]!.margin.marginCents = null;
    const result = decomposeMonthlyProfit('2026-09', '2026-08', rows, '2026-10-30');
    expect(result.comparable).toBe(false);
    expect(result.items).toEqual([]);
    expect(result.explainedSalesChangeCents).toBe(result.salesChangeCents);
    expect(decomposeMonthlyProfit('2026-09', '2026-08', rows, '2026-09-30').comparable).toBe(false);
  });
});
