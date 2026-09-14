import { describe, expect, it } from 'vitest';
import {
  calculateContractItemSupplyGap,
  isItemDeliverableForContract,
} from '../../shared/src/lib/allocation-rules';

describe('SC-03: 供应保障、合同履约缺口与可发货单源判定规则测试', () => {
  it('产品未配置或停用时，缺口为 null，阻止自动采购和分配', () => {
    const res = calculateContractItemSupplyGap({
      contractQuantity: 3,
      deliveredQuantity: 0,
      activeOnHandAllocated: 0,
      activePurchaseAllocated: 0,
      hasConfiguredProduct: false,
    });

    expect(res.hasConfiguredProduct).toBe(false);
    expect(res.openGapQuantity).toBeNull();
  });

  it('准确计算待履约净数量与未落实缺口', () => {
    // 合同订购 10 台，已交付 1 台，现货锁定 2 台，采购在途 2 台
    // 待履约 = 10 - 1 = 9 台
    // 已落实分配 = 2 + 2 = 4 台
    // 未落实缺口 = 9 - 4 = 5 台
    const res = calculateContractItemSupplyGap({
      contractQuantity: 10,
      deliveredQuantity: 1,
      activeOnHandAllocated: 2,
      activePurchaseAllocated: 2,
      hasConfiguredProduct: true,
    });

    expect(res.pendingFulfillmentQuantity).toBe(9);
    expect(res.activeOnHandAllocated).toBe(2);
    expect(res.activePurchaseAllocated).toBe(2);
    expect(res.totalAllocatedQuantity).toBe(4);
    expect(res.openGapQuantity).toBe(5);
    expect(res.isFullyCovered).toBe(false);
  });

  it('当现货锁定与在途分配完全满足待履约数量时，缺口为 0 且 isFullyCovered 为 true', () => {
    const res = calculateContractItemSupplyGap({
      contractQuantity: 3,
      deliveredQuantity: 0,
      activeOnHandAllocated: 2,
      activePurchaseAllocated: 1,
      hasConfiguredProduct: true,
    });

    expect(res.pendingFulfillmentQuantity).toBe(3);
    expect(res.openGapQuantity).toBe(0);
    expect(res.isFullyCovered).toBe(true);
  });

  it('单源可发货条件判定：必须公司所有、公司在库、待售且质检合格', () => {
    // 合格待售在库品
    expect(
      isItemDeliverableForContract({
        ownership: 'company',
        custodyStatus: 'company',
        intendedUse: 'sale',
        qualityStatus: 'qualified',
      }),
    ).toBe(true);

    // 样机不可发
    expect(
      isItemDeliverableForContract({
        ownership: 'company',
        custodyStatus: 'company',
        intendedUse: 'demo',
        qualityStatus: 'qualified',
      }),
    ).toBe(false);

    // 客户寄修品不可发
    expect(
      isItemDeliverableForContract({
        ownership: 'customer',
        custodyStatus: 'company',
        intendedUse: 'sale',
        qualityStatus: 'qualified',
      }),
    ).toBe(false);

    // 待检或不合格不可发
    expect(
      isItemDeliverableForContract({
        ownership: 'company',
        custodyStatus: 'company',
        intendedUse: 'sale',
        qualityStatus: 'pending_inspection',
      }),
    ).toBe(false);
    expect(
      isItemDeliverableForContract({
        ownership: 'company',
        custodyStatus: 'company',
        intendedUse: 'sale',
        qualityStatus: 'unqualified',
      }),
    ).toBe(false);
  });
});
