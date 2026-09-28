import { describe, expect, it } from 'vitest';
import {
  compareMonthlyAmount,
  trendLinePath,
} from '../../web/src/modules/contract/monthly-profit-presentation';

describe('月度利润图表的边界口径', () => {
  it('金额缺失不比较；零基数和亏损基数不显示误导的百分比', () => {
    expect(compareMonthlyAmount(null, 100)).toBeNull();
    expect(compareMonthlyAmount(100, null)).toBeNull();
    expect(compareMonthlyAmount(100, 0)).toEqual({ difference: 100, percent: null });
    expect(compareMonthlyAmount(-50, -100)).toEqual({ difference: 50, percent: null });
    expect(compareMonthlyAmount(0, 0)).toEqual({ difference: 0, percent: 0 });
    expect(compareMonthlyAmount(125, 100)).toEqual({ difference: 25, percent: 25 });
  });

  it('趋势保留真实零值和负值，未知月份断开，不跨月插值', () => {
    expect(
      trendLinePath(
        [0, 10, null, -5, null, 12],
        (index) => index,
        (value) => value,
      ),
    ).toBe('M 0 0 L 1 10  M 3 -5  M 5 12');
  });
});
