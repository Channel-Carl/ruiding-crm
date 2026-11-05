import { describe, expect, it } from 'vitest';
import type { InventoryBacklogFactItem } from '@ruiding/shared';
import {
  classifyInventoryBacklog,
  DEFAULT_INVENTORY_BACKLOG_CONFIG,
  normalizeInventoryBacklogConfig,
} from '../../web/src/modules/inventory/utils/inventory-classification';

function item(overrides: Partial<InventoryBacklogFactItem> = {}): InventoryBacklogFactItem {
  return {
    productId: 1,
    brand: 'FAKE',
    model: 'BACKLOG',
    specification: null,
    inventoryMode: 'serial',
    availableQuantity: 1,
    allocatedQuantity: 0,
    overdueAllocatedQuantity: 0,
    overdueAllocatedContractCount: 0,
    knownAvailableValueCents: 6_000_000,
    knownOverdueAllocatedValueCents: 0,
    unknownCostQuantity: 0,
    costComplete: true,
    longestAgingDays: 400,
    earliestInboundDate: '2025-01-01',
    earliestAllocatedDate: null,
    recentShippedQuantity: 0,
    activeContractPendingQuantity: 0,
    details: [
      {
        kind: 'serial',
        id: 1,
        referenceNo: 'FAKE-1',
        inboundDate: '2025-01-01',
        agingDays: 400,
        availableQuantity: 1,
        allocatedQuantity: 0,
        overdueAllocatedQuantity: 0,
        unitCostCents: 6_000_000,
        allocations: [],
      },
    ],
    ...overrides,
  };
}

describe('库存积压前端分类引擎', () => {
  it('高货值、半年以上、零动销的序列号库存命中 P0', () => {
    const result = classifyInventoryBacklog(item(), DEFAULT_INVENTORY_BACKLOG_CONFIG);
    expect(result.urgency).toBe('P0');
    expect(result.tags).toContain('窗口期零动销');
    expect(result.tags).toContain('高资金占用');
  });

  it('刚入库新品即使超过十万元也不进入 P1', () => {
    const result = classifyInventoryBacklog(
      item({
        knownAvailableValueCents: 12_000_000,
        longestAgingDays: 10,
        recentShippedQuantity: 2,
        details: [
          {
            kind: 'batch',
            id: 2,
            referenceNo: 'NEW-1',
            inboundDate: '2026-10-26',
            agingDays: 10,
            availableQuantity: 1,
            allocatedQuantity: 0,
            overdueAllocatedQuantity: 0,
            unitCostCents: 12_000_000,
            allocations: [],
          },
        ],
      }),
      DEFAULT_INVENTORY_BACKLOG_CONFIG,
    );
    expect(result.urgency).toBe('normal');
  });

  it('混龄库存保留最长库龄预警，并给出达到当前档位的数量和占比', () => {
    const result = classifyInventoryBacklog(
      item({
        inventoryMode: 'batch',
        availableQuantity: 100,
        longestAgingDays: 400,
        details: [
          {
            kind: 'batch',
            id: 1,
            referenceNo: 'OLD-1',
            inboundDate: '2025-10-01',
            agingDays: 400,
            availableQuantity: 1,
            allocatedQuantity: 0,
            overdueAllocatedQuantity: 0,
            unitCostCents: 50_000,
            allocations: [],
          },
          {
            kind: 'batch',
            id: 2,
            referenceNo: 'NEW-99',
            inboundDate: '2026-10-26',
            agingDays: 10,
            availableQuantity: 99,
            allocatedQuantity: 0,
            overdueAllocatedQuantity: 0,
            unitCostCents: 50_000,
            allocations: [],
          },
        ],
      }),
      DEFAULT_INVENTORY_BACKLOG_CONFIG,
    );
    expect(result.agingBand).toBe('dead');
    expect(result.agingBandAvailableQuantity).toBe(1);
    expect(result.agingBandAvailableRatio).toBe(0.01);
  });

  it('有活合同待发时不标记零动销死库存', () => {
    const result = classifyInventoryBacklog(
      item({ activeContractPendingQuantity: 2 }),
      DEFAULT_INVENTORY_BACKLOG_CONFIG,
    );
    expect(result.motionSignals).toContain('pending');
    expect(result.motionSignals).not.toContain('zero');
    expect(result.urgency).not.toBe('P0');
  });

  it('去化定位与交付滞留可同时存在', () => {
    const result = classifyInventoryBacklog(
      item({ overdueAllocatedQuantity: 1 }),
      DEFAULT_INVENTORY_BACKLOG_CONFIG,
    );
    expect(result.urgency).toBe('P0');
    expect(result.deliveryDelayed).toBe(true);
    expect(result.tags).toContain('存在超期锁库');
  });

  it('无成本权限时不凭未知金额命中 P0/P1，但仍可按库龄命中 P2', () => {
    const result = classifyInventoryBacklog(
      item({ knownAvailableValueCents: null }),
      DEFAULT_INVENTORY_BACKLOG_CONFIG,
    );
    expect(result.costBand).toBeNull();
    expect(result.urgency).toBe('P2');
    expect(result.tags).not.toContain('普通货值');
  });

  it('规则阈值归一化保持金额和库龄顺序', () => {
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
