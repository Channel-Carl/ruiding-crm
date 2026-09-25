import { describe, expect, it } from 'vitest';
import {
  procurementCostAnalysisQuerySchema,
  procurementCostAnalysisResultSchema,
} from '../../shared/src/schemas/procurement-pricing-analysis';

describe('procurement-pricing-analysis schema', () => {
  it('parses valid query parameters with defaults', () => {
    const parsed = procurementCostAnalysisQuerySchema.parse({
      productId: '10',
      page: '2',
      pageSize: '15',
    });
    expect(parsed.productId).toBe(10);
    expect(parsed.page).toBe(2);
    expect(parsed.pageSize).toBe(15);
  });

  it('rejects invalid date range where startDate > endDate', () => {
    expect(() =>
      procurementCostAnalysisQuerySchema.parse({
        startDate: '2026-05-10',
        endDate: '2026-05-01',
      }),
    ).toThrow('结束日期不能早于开始日期');
  });

  it('validates a complete result structure', () => {
    const mockResult = {
      summary: {
        totalUnits: 10,
        totalBareAmountCents: 1000000,
        totalLandedAmountCents: 1050000,
        totalOtherCostCents: 50000,
        weightedAvgBarePriceCents: 100000,
        weightedAvgLandedPriceCents: 105000,
        medianBarePriceCents: 100000,
        medianLandedPriceCents: 105000,
        minBarePriceCents: 90000,
        maxBarePriceCents: 110000,
        minLandedPriceCents: 95000,
        maxLandedPriceCents: 115000,
        latestBarePriceCents: 100000,
        latestLandedPriceCents: 105000,
        latestOrderDate: '2026-09-20',
        orderCount: 3,
        minBarePriceOrderId: 1,
        maxBarePriceOrderId: 2,
        minLandedPriceOrderId: 1,
        maxLandedPriceOrderId: 2,
        latestOrderId: 3,
      },
      trend: [
        {
          period: '2026-09',
          avgBarePriceCents: 100000,
          avgLandedPriceCents: 105000,
          totalUnits: 10,
          orderCount: 3,
        },
      ],
      scatterPoints: [
        {
          orderId: 1,
          orderNo: 'PO260901',
          orderDate: '2026-09-01',
          period: '2026-09',
          bareUnitPriceCents: 100000,
          landedUnitPriceCents: 105000,
          unitOtherCostCents: 5000,
          quantity: 2,
          supplierName: '测试供应商',
        },
      ],
      factors: {
        bySupplier: [
          {
            key: '1',
            label: '测试供应商',
            avgBarePriceCents: 100000,
            avgLandedPriceCents: 105000,
            count: 3,
          },
        ],
        byQuantityTier: [
          {
            key: 'tier_1',
            label: '单台采购 (1台)',
            avgBarePriceCents: 110000,
            avgLandedPriceCents: 115000,
            count: 1,
          },
        ],
      },
      items: [
        {
          id: 101,
          orderId: 1,
          orderNo: 'PO260901',
          orderDate: '2026-09-01',
          productId: 10,
          brand: 'BrandA',
          model: 'ModelX',
          productName: '测试产品',
          supplierId: 1,
          supplierName: '测试供应商',
          quantity: 2,
          currency: 'CNY',
          fxRate: 100000000,
          originalUnitPriceCents: 100000,
          bareUnitPriceCents: 100000,
          landedUnitPriceCents: 105000,
          unitOtherCostCents: 5000,
          otherCostRatio: 5,
          amountCents: 200000,
          landedAmountCents: 210000,
          status: 'ordered',
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    };

    const parsed = procurementCostAnalysisResultSchema.parse(mockResult);
    expect(parsed.total).toBe(1);
    expect(parsed.summary.totalOtherCostCents).toBe(50000);
  });
});
