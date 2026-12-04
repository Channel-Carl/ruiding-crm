import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INVENTORY_FOCUS_SETTINGS,
  evaluateInventoryFocus,
  summarizeInventoryAging,
  inventoryFocusSettingsSchema,
  updateInventoryFocusSettingsSchema,
  type InventoryBacklogDetail,
  type InventoryBacklogFactItem,
  type InventoryFocusSettings,
} from '@ruiding/shared';

function detail(
  quantity = 1,
  age: number | null = 400,
  cost: number | null = 6_000_000,
): InventoryBacklogDetail {
  return {
    kind: 'batch',
    id: 1,
    referenceNo: 'FAKE',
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
    specification: '',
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
const evaluate = (
  value = item(),
  settings: InventoryFocusSettings = DEFAULT_INVENTORY_FOCUS_SETTINGS,
  cost = true,
) => evaluateInventoryFocus(value, settings, cost);

describe('库存重点清单：一个组织规则，逐台逐批计算', () => {
  it.each(['serial', 'batch'] as const)('近期成交不会取消%s老库存的关注', (inventoryMode) => {
    expect(evaluate(item({ inventoryMode, recentShippedQuantity: 2 })).selected).toBe(true);
  });
  it('未锁货需求不排除整个产品，也不伪造老货已被覆盖', () => {
    const value = evaluate(
      item({ unallocatedDemandQuantity: 2, activeContractPendingQuantity: 3 }),
    );
    expect(value.selected).toBe(true);
    expect(value.warnings.join('')).toContain('未锁货合同需求待核对');
  });
  it('一件旧货和99件新品不能借新品金额跨过关注门槛', () => {
    const value = evaluate(
      item({ availableQuantity: 100, details: [detail(1, 400, 200_000), detail(99, 10, 200_000)] }),
    );
    expect(value).toMatchObject({
      selected: false,
      agedAvailableQuantity: 1,
      knownAgedValueCents: 200_000,
    });
  });
  it('同一库龄子集逐批成本求和，不采用均价；边界恰好入选', () => {
    expect(
      evaluate(
        item({
          details: [
            detail(2, 180, 1_000_000),
            detail(3, 179, 10_000_000),
            detail(1, 180, 3_000_000),
          ],
        }),
      ),
    ).toMatchObject({ selected: true, agedAvailableQuantity: 3, knownAgedValueCents: 5_000_000 });
  });
  it('高价新品不能自动当积压，人工加入明确未到库龄', () => {
    const value = item({ details: [detail(1, 10, 12_000_000)] });
    expect(evaluate(value).selected).toBe(false);
    const manual = evaluate(value, {
      ...DEFAULT_INVENTORY_FOCUS_SETTINGS,
      overrides: [{ productId: 1, decision: 'include' }],
    });
    expect(manual).toMatchObject({
      selected: true,
      agedAvailableQuantity: 0,
      knownAgedValueCents: 0,
    });
    expect(manual.warnings.join('')).toContain('尚未达到关注库龄');
  });
  it('人工取消优先于自动规则，移除人工选择后恢复自动', () => {
    expect(
      evaluate(item(), {
        ...DEFAULT_INVENTORY_FOCUS_SETTINGS,
        overrides: [{ productId: 1, decision: 'exclude' }],
      }).selected,
    ).toBe(false);
    expect(evaluate().selected).toBe(true);
  });
  it.each([
    item({ issues: ['库存占用不一致'] }),
    item({ unallocatedDemandQuantity: null }),
    item({ availableQuantity: 0 }),
  ])('人工加入不能绕过异常或无可用库存', (value) => {
    expect(
      evaluate(value, {
        ...DEFAULT_INVENTORY_FOCUS_SETTINGS,
        overrides: [{ productId: 1, decision: 'include' }],
      }).selected,
    ).toBe(false);
  });
  it('已知成本足够可以确认下限；不足且有缺失时必须待核对', () => {
    const enough = evaluate(item({ details: [detail(), detail(1, 400, 0)] }));
    expect(enough).toMatchObject({
      selected: true,
      knownAgedValueCents: 6_000_000,
      unknownAgedCostQuantity: 1,
    });
    expect(enough.warnings.join('')).toContain('已知部分');
    const insufficient = evaluate(item({ details: [detail(1, 400, 100_000), detail(1, 400, 0)] }));
    expect(insufficient).toMatchObject({
      selected: false,
      status: 'review',
      unknownAgedCostQuantity: 1,
    });
  });
  it('无采购查看权不泄漏金额、人工选择或资金衍生关注结果', () => {
    const value = evaluate(
      item(),
      { ...DEFAULT_INVENTORY_FOCUS_SETTINGS, overrides: [{ productId: 1, decision: 'include' }] },
      false,
    );
    expect(value).toMatchObject({
      selected: false,
      decision: 'auto',
      knownAgedValueCents: null,
      status: 'review',
    });
    expect(value.reasons.join('')).not.toContain('达到关注金额');
  });
  it('无有效日期不纳入库龄子集，实际接口应同时报告日期异常', () => {
    expect(evaluate(item({ issues: ['入库日期无效'], details: [detail(1, null)] }))).toMatchObject({
      selected: false,
      status: 'review',
      agedAvailableQuantity: 0,
    });
  });

  it('没有可用库存时仍然披露占用异常，不用无货状态掩盖问题', () => {
    const result = evaluate(item({ availableQuantity: 0, issues: ['占用数量大于在库数量'] }));
    expect(result).toMatchObject({ status: 'review', selected: false });
    expect(result.warnings).toContain('占用数量大于在库数量');
  });
  it('数量和金额超出安全整数必须报错', () => {
    expect(() => summarizeInventoryAging([detail(2, 400, Number.MAX_SAFE_INTEGER)])).toThrow(
      RangeError,
    );
  });
  it('存储配置严格校验，不能静默容错或重复设置同一产品', () => {
    expect(
      inventoryFocusSettingsSchema.safeParse({
        ...DEFAULT_INVENTORY_FOCUS_SETTINGS,
        overrides: [
          { productId: 1, decision: 'include' },
          { productId: 1, decision: 'exclude' },
        ],
      }).success,
    ).toBe(false);
    expect(
      updateInventoryFocusSettingsSchema.safeParse({
        version: 0,
        minAgingDays: 0,
        minKnownValueCents: 1,
      }).success,
    ).toBe(false);
    expect(
      updateInventoryFocusSettingsSchema.safeParse({
        version: 0,
        minAgingDays: 180,
        minKnownValueCents: 1,
        extra: true,
      }).success,
    ).toBe(false);
  });
});
