import { describe, expect, it } from 'vitest';
import {
  summarizeInventoryAging,
  type InventoryBacklogDetail,
  type InventoryBacklogFactItem,
} from '@ruiding/shared';
import {
  classifyInventoryBacklog,
  DEFAULT_INVENTORY_BACKLOG_CONFIG,
  normalizeInventoryBacklogConfig,
} from '../../web/src/modules/inventory/utils/inventory-classification';

function detail(
  id = 1,
  quantity = 1,
  age = 400,
  cost: number | null = 6_000_000,
): InventoryBacklogDetail {
  return {
    kind: 'batch',
    id,
    referenceNo: `FAKE-${id}`,
    inboundDate: '2025-01-01',
    agingDays: age,
    onHandQuantity: quantity,
    availableQuantity: quantity,
    allocatedQuantity: 0,
    longLockedQuantity: 0,
    unitCostCents: cost,
    issues: [],
    allocations: [],
  };
}
function item(overrides: Partial<InventoryBacklogFactItem> = {}): InventoryBacklogFactItem {
  return {
    productId: 1,
    brand: 'FAKE',
    model: 'BACKLOG',
    specification: null,
    inventoryMode: 'batch',
    onHandQuantity: 1,
    availableQuantity: 1,
    allocatedQuantity: 0,
    effectiveAllocatedQuantity: 0,
    unallocatedDemandQuantity: 0,
    potentialCoveredQuantity: 0,
    unsupportedAvailableQuantity: 1,
    longLockedQuantity: 0,
    longLockedContractCount: 0,
    knownAvailableValueCents: 6_000_000,
    knownLongLockedValueCents: 0,
    unknownLongLockedCostQuantity: 0,
    longLockedCostComplete: true,
    unknownCostQuantity: 0,
    costComplete: true,
    longestAgingDays: 400,
    earliestInboundDate: '2025-01-01',
    earliestAllocatedDate: null,
    recentShippedQuantity: 0,
    activeContractPendingQuantity: 0,
    overduePendingQuantity: 0,
    missingDeliveryDateQuantity: 0,
    futureDeliveryQuantity: 0,
    issues: [],
    demands: [],
    details: [detail()],
    ...overrides,
  };
}
const classify = (value: InventoryBacklogFactItem) =>
  classifyInventoryBacklog(value, DEFAULT_INVENTORY_BACKLOG_CONFIG);

describe('库存积压：同一库龄子集的资金与需求', () => {
  it.each(['serial', 'batch'] as const)(
    '高额老库存不因 %s 管理方式降档，近期成交不抹掉老货',
    (mode) => {
      expect(classify(item({ inventoryMode: mode, recentShippedQuantity: 1 })).urgency).toBe('P0');
    },
  );
  it.each([0, 2])('10天的12万元新品不因近月交付量=%i而进积压分类', (recentShippedQuantity) => {
    expect(
      classify(
        item({
          longestAgingDays: 10,
          recentShippedQuantity,
          knownAvailableValueCents: 12_000_000,
          details: [detail(1, 1, 10, 12_000_000)],
        }),
      ).urgency,
    ).toBe('normal');
  });
  it('1件旧货不借99件新品金额进P0/P1，卡片使用旧货2千元', () => {
    const result = classify(
      item({
        availableQuantity: 100,
        knownAvailableValueCents: 20_000_000,
        details: [detail(1, 1, 420, 200_000), detail(2, 99, 15, 200_000)],
      }),
    );
    expect(result.urgency).toBe('P2');
    expect(result.riskKnownValueCents).toBe(200_000);
    expect(result.agingBandAvailableQuantity).toBe(1);
    expect(result.agingBandAvailableRatio).toBe(0.01);
  });
  it('P0选择半年以上范围时，同时包含严重档和预警档，不能只用最老档', () => {
    const result = classify(
      item({ details: [detail(1, 1, 420, 200_000), detail(2, 1, 200, 6_000_000)] }),
    );
    expect(result.urgency).toBe('P0');
    expect(result.riskKnownValueCents).toBe(6_200_000);
    expect(result.agingBandKnownValueCents).toBe(200_000);
  });
  it('已由锁库覆盖的待发不抑制自由库存去化', () => {
    const result = classify(
      item({ activeContractPendingQuantity: 3, effectiveAllocatedQuantity: 3 }),
    );
    expect(result.urgency).toBe('P0');
    expect(result.motionSignals).toContain('zero');
    expect(result.motionSignals).not.toContain('pending');
  });
  it('未占供需求保留潜在覆盖提示，与零交付并存，但不直接认定P0', () => {
    const result = classify(
      item({ activeContractPendingQuantity: 2, unallocatedDemandQuantity: 2 }),
    );
    expect(result.urgency).toBe('P1');
    expect(result.motionSignals).toEqual(expect.arrayContaining(['pending', 'zero']));
  });
  it('长期锁库和交货逾期分别保留，不改变自由库存资金', () => {
    const result = classify(item({ longLockedQuantity: 1, overduePendingQuantity: 2 }));
    expect(result.urgency).toBe('P0');
    expect(result.longLocked).toBe(true);
    expect(result.tags).toContain('约定交期已过仍待发');
  });
  it('无成本权限显示未评估，不能显示低风险P2', () => {
    const result = classify(
      item({ knownAvailableValueCents: null, details: [detail(1, 1, 400, null)] }),
    );
    expect(result.urgency).toBe('unassessed');
    expect(result.costBand).toBeNull();
    expect(result.riskKnownValueCents).toBeNull();
  });
  it('成本不完整不能因已知金额低而判P2，但已知下界过门槛可确认高额', () => {
    expect(classify(item({ details: [detail(1, 1, 400, 0)] })).urgency).toBe('unassessed');
    expect(classify(item({ details: [detail(), detail(2, 1, 400, 0)] })).urgency).toBe('P0');
  });
  it('异常分配或日期不伪装成低风险', () => {
    expect(
      classify(item({ issues: ['库存不一致'], unallocatedDemandQuantity: null })).urgency,
    ).toBe('unassessed');
    expect(classify(item({ availableQuantity: 0, details: [] })).urgency).toBe('unavailable');
  });
  it('已有个人规则保留，明确恢复默认才取消自定义形态限制', () => {
    const rules = structuredClone(DEFAULT_INVENTORY_BACKLOG_CONFIG.rules);
    rules[0]!.inventoryModes = ['serial'];
    const config = normalizeInventoryBacklogConfig({ ...DEFAULT_INVENTORY_BACKLOG_CONFIG, rules });
    expect(classifyInventoryBacklog(item(), config).urgency).toBe('P1');
    expect(config.rules[0]!.inventoryModes).toEqual(['serial']);
  });
  it('非连续库龄选择只合计选中记录的独立成本', () => {
    const config = structuredClone(DEFAULT_INVENTORY_BACKLOG_CONFIG);
    config.rules[0]!.agingBands = ['dead', 'attention'];
    const result = classifyInventoryBacklog(
      item({
        details: [
          detail(1, 1, 400, 200_000),
          detail(2, 1, 200, 8_000_000),
          detail(3, 1, 100, 6_000_000),
        ],
      }),
      config,
    );
    expect(result.riskKnownValueCents).toBe(6_200_000);
  });
  it('选择预警档时可以命中混龄中的预警库存，不被最老档覆盖', () => {
    const config = structuredClone(DEFAULT_INVENTORY_BACKLOG_CONFIG);
    config.rules[0]!.agingBands = ['warning'];
    const result = classifyInventoryBacklog(
      item({ details: [detail(1, 1, 400, 200_000), detail(2, 1, 200, 6_000_000)] }),
      config,
    );
    expect(result.urgency).toBe('P0');
    expect(result.riskKnownValueCents).toBe(6_000_000);
  });
  it('库龄区间互斥且独立成本可对账，日期未知不凭空归入新货', () => {
    const details = [
      detail(1, 2, 89, 100),
      detail(2, 1, 90, 200),
      detail(3, 1, 180, 300),
      detail(4, 1, 360, 400),
    ];
    const ranges = [
      [0, 90],
      [90, 180],
      [180, 360],
      [360, Infinity],
    ];
    const values = ranges.map(([min, max]) => summarizeInventoryAging(details, min, max));
    expect(values.map((v) => v.quantity)).toEqual([2, 1, 1, 1]);
    expect(values.reduce((sum, v) => sum + v.knownValueCents!, 0)).toBe(1100);
    expect(summarizeInventoryAging([{ ...detail(), agingDays: null }], 0).quantity).toBe(0);
    expect(() => summarizeInventoryAging([detail(1, 2, 100, Number.MAX_SAFE_INTEGER)])).toThrow(
      RangeError,
    );
  });
  it('阈值归一化保持顺序', () => {
    const config = normalizeInventoryBacklogConfig({
      highTiedUpWan: 2,
      mediumTiedUpWan: 5,
      deadAgingDays: 30,
      warningAgingDays: 180,
      attentionAgingDays: 90,
    });
    expect(config.highTiedUpWan).toBe(5);
    expect(config.deadAgingDays).toBe(180);
  });
});
