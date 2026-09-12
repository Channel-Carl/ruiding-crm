import { describe, expect, it } from 'vitest';
import { allocateCostByRatio } from '../../shared/src/lib/cost-allocation';

describe('Cost Allocation Algorithm (最大余数法费用分摊)', () => {
  it('标准整除分摊：按基准金额严格比例分配', () => {
    const targets = [
      { targetType: 'inventory_item' as const, targetId: 1, baseAmountCents: 1000 },
      { targetType: 'inventory_item' as const, targetId: 2, baseAmountCents: 3000 },
    ];
    // 总费用 400 分 (4.00元)
    const res = allocateCostByRatio(400, targets);
    expect(res).toHaveLength(2);
    expect(res[0].allocatedCnyCents).toBe(100);
    expect(res[1].allocatedCnyCents).toBe(300);
    expect(res.reduce((s, r) => s + r.allocatedCnyCents, 0)).toBe(400);
  });

  it('不能整除时：最大余数法补齐，分摊合计严格等于费用总额', () => {
    const targets = [
      { targetType: 'inventory_item' as const, targetId: 1, baseAmountCents: 10000 },
      { targetType: 'inventory_item' as const, targetId: 2, baseAmountCents: 10000 },
      { targetType: 'inventory_item' as const, targetId: 3, baseAmountCents: 10000 },
    ];
    // 100 分除以 3：33.333... 分
    // 基础每项 33 分，余数 1 分补给第一项
    const res = allocateCostByRatio(100, targets);
    expect(res[0].allocatedCnyCents).toBe(34);
    expect(res[1].allocatedCnyCents).toBe(33);
    expect(res[2].allocatedCnyCents).toBe(33);
    expect(res.reduce((s, r) => s + r.allocatedCnyCents, 0)).toBe(100);
  });

  it('不同权重下的余分分配优先级', () => {
    const targets = [
      { targetType: 'inventory_item' as const, targetId: 1, baseAmountCents: 5000 }, // 50%
      { targetType: 'inventory_item' as const, targetId: 2, baseAmountCents: 2000 }, // 20%
      { targetType: 'inventory_item' as const, targetId: 3, baseAmountCents: 3000 }, // 30%
    ];
    // 1001 分：
    // 1: 500.5 -> 500 (rem 0.5)
    // 2: 200.2 -> 200 (rem 0.2)
    // 3: 300.3 -> 300 (rem 0.3)
    // 余数 1 分补给 1 (0.5 最大)
    const res = allocateCostByRatio(1001, targets);
    expect(res[0].allocatedCnyCents).toBe(501);
    expect(res[1].allocatedCnyCents).toBe(200);
    expect(res[2].allocatedCnyCents).toBe(300);
    expect(res.reduce((s, r) => s + r.allocatedCnyCents, 0)).toBe(1001);
  });

  it('基数为零时禁止自动比例分摊并抛出异常', () => {
    const targets = [
      { targetType: 'inventory_item' as const, targetId: 1, baseAmountCents: 0 },
      { targetType: 'inventory_item' as const, targetId: 2, baseAmountCents: 0 },
    ];
    expect(() => allocateCostByRatio(500, targets)).toThrow('基数为零时禁止自动比例分摊');
  });

  it('分摊金额为零时返回全零结果', () => {
    const targets = [
      { targetType: 'inventory_item' as const, targetId: 1, baseAmountCents: 2000 },
      { targetType: 'inventory_item' as const, targetId: 2, baseAmountCents: 3000 },
    ];
    const res = allocateCostByRatio(0, targets);
    expect(res[0].allocatedCnyCents).toBe(0);
    expect(res[1].allocatedCnyCents).toBe(0);
    expect(res.reduce((s, r) => s + r.allocatedCnyCents, 0)).toBe(0);
  });
});
