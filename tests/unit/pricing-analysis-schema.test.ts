import { describe, expect, it } from 'vitest';
import { pricingAnalysisQuerySchema, provinceToRegion } from '@ruiding/shared';

describe('pricingAnalysisQuerySchema', () => {
  it('uses default values for customerRole, page, and pageSize', () => {
    const parsed = pricingAnalysisQuerySchema.parse({});
    expect(parsed.customerRole).toBe('end_user');
    expect(parsed.page).toBe(1);
    expect(parsed.pageSize).toBe(20);
  });

  it('transforms comma-separated customerTypes into an array', () => {
    const parsed = pricingAnalysisQuerySchema.parse({
      customerTypes: 'university,research_institute,enterprise',
    });
    expect(parsed.customerTypes).toEqual(['university', 'research_institute', 'enterprise']);
  });

  it('coerces productId and page numbers', () => {
    const parsed = pricingAnalysisQuerySchema.parse({
      productId: '42',
      page: '3',
      pageSize: '50',
    });
    expect(parsed.productId).toBe(42);
    expect(parsed.page).toBe(3);
    expect(parsed.pageSize).toBe(50);
  });

  it('rejects unknown customer types instead of casting them as valid values', () => {
    expect(() => pricingAnalysisQuerySchema.parse({ customerTypes: 'university,not_a_type' }))
      .toThrow();
  });

  it('rejects an inverted date range', () => {
    expect(() => pricingAnalysisQuerySchema.parse({
      startDate: '2026-09-12',
      endDate: '2026-01-01',
    })).toThrow('结束日期不能早于开始日期');
  });
});

describe('provinceToRegion', () => {
  it('correctly maps provinces to major Chinese geographical regions', () => {
    expect(provinceToRegion('北京市')).toBe('华北');
    expect(provinceToRegion('河北省')).toBe('华北');
    expect(provinceToRegion('内蒙古')).toBe('华北');
    expect(provinceToRegion('内蒙古自治区')).toBe('华北');
    expect(provinceToRegion('江苏省')).toBe('华东');
    expect(provinceToRegion('上海市')).toBe('华东');
    expect(provinceToRegion('广东省')).toBe('华南');
    expect(provinceToRegion('湖北省')).toBe('华中');
    expect(provinceToRegion('四川省')).toBe('西南');
    expect(provinceToRegion('重庆市')).toBe('西南');
    expect(provinceToRegion('陕西省')).toBe('西北');
    expect(provinceToRegion('辽宁省')).toBe('东北');
    expect(provinceToRegion('未知')).toBe('其他');
    expect(provinceToRegion(null)).toBe('其他');
  });
});
