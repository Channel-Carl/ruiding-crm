import { describe, expect, it } from 'vitest';
import { calculateLandedCosts } from '../../shared/src/lib/landed-cost';

describe('calculateLandedCosts', () => {
  it('当其他成本为 0 时，到岸单价等于自身单价', () => {
    const items = [
      { id: 1, quantity: 2, rmbUnitPriceCents: 10000 },
      { id: 2, quantity: 1, rmbUnitPriceCents: 5000 },
    ];
    const res = calculateLandedCosts(items, 0);
    expect(res).toHaveLength(2);
    expect(res[0].landedUnitPriceCents).toBe(10000);
    expect(res[0].allocatedOtherCostCents).toBe(0);
    expect(res[1].landedUnitPriceCents).toBe(5000);
    expect(res[1].allocatedOtherCostCents).toBe(0);
  });

  it('按金额比例精确分摊整单杂费并处理余数', () => {
    // 总金额：2台 * 50000 = 100000分(1000元)；10台 * 1000 = 10000分(100元)；总商品金额 110000分
    // 其他成本：3000分(30元)
    const items = [
      { id: 1, quantity: 2, rmbUnitPriceCents: 50000 },
      { id: 2, quantity: 10, rmbUnitPriceCents: 1000 },
    ];
    const res = calculateLandedCosts(items, 3000);
    const sumAllocated = res.reduce((acc, cur) => acc + cur.allocatedOtherCostCents, 0);
    expect(sumAllocated).toBe(3000); // 确保总分摊一分不差

    // 贵重仪器占比大，分摊大头
    expect(res[0].allocatedOtherCostCents).toBeGreaterThan(res[1].allocatedOtherCostCents);
    expect(res[0].landedUnitPriceCents).toBeGreaterThan(50000);
    expect(res[1].landedUnitPriceCents).toBeGreaterThan(1000);
  });

  it('空明细列表安全返回空数组', () => {
    expect(calculateLandedCosts([], 5000)).toEqual([]);
  });
});
