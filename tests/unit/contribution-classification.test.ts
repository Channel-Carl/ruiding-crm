import { expect, it } from 'vitest';
import { profitContributionQuerySchema } from '@ruiding/shared';
import { classifyContribution } from '../../api/src/lib/contribution-classification';

it('销售额与毛利率独立分类，等于分界值归高，例外状态不混入四类', () => {
  const thresholds = { highSalesCents: 10000, highMarginRatePct: 20 };
  expect(classifyContribution(10000, 20, thresholds)).toBe('high_sales_high_margin');
  expect(classifyContribution(10000, 19.99, thresholds)).toBe('high_sales_low_margin');
  expect(classifyContribution(9999, 20, thresholds)).toBe('low_sales_high_margin');
  expect(classifyContribution(9999, 19.99, thresholds)).toBe('low_sales_low_margin');
  expect(classifyContribution(10000, -1, thresholds)).toBe('loss');
  expect(classifyContribution(10000, null, thresholds)).toBe('pending_cost');
  expect(classifyContribution(0, null, thresholds)).toBe('no_sales');
  expect(classifyContribution(10000, 20, { ...thresholds, highSalesCents: 10001 })).toBe(
    'low_sales_high_margin',
  );
  expect(classifyContribution(10000, 20, { ...thresholds, highMarginRatePct: 21 })).toBe(
    'high_sales_low_margin',
  );
});

it('分视角默认值和查询阈值校验：拒绝非整数金额、无穷数和越界比例', () => {
  const query = { startMonth: '2026-01', endMonth: '2026-06' };
  expect(profitContributionQuerySchema.parse(query).highSalesCents).toBe(100_000_000);
  expect(
    profitContributionQuerySchema.parse({ ...query, dimension: 'product' }).highSalesCents,
  ).toBe(10_000_000);
  for (const extra of [
    { highSalesCents: 0 },
    { highSalesCents: -1 },
    { highSalesCents: 1.1 },
    { highSalesCents: Number.MAX_SAFE_INTEGER + 1 },
    { highSalesCents: 'Infinity' },
    { highMarginRatePct: -1 },
    { highMarginRatePct: 101 },
    { highMarginRatePct: 'NaN' },
  ])
    expect(profitContributionQuerySchema.safeParse({ ...query, ...extra }).success).toBe(false);
});
