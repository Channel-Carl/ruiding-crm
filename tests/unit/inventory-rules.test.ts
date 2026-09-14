import { describe, expect, it } from 'vitest';
import {
  calculateBatchAvailable,
  isBatchSellable,
  isItemSellable,
  normalizeSerialNo,
} from '../../shared/src/lib/inventory-rules';

describe('SC-02 库存规则与判定单源测试', () => {
  describe('normalizeSerialNo', () => {
    it('去除首尾与中间空格，统一转为大写', () => {
      expect(normalizeSerialNo('  sn-1234-ab  ')).toBe('SN-1234-AB');
      expect(normalizeSerialNo('sn 5678 cd')).toBe('SN5678CD');
      expect(normalizeSerialNo('sn\t9999\n')).toBe('SN9999');
      expect(normalizeSerialNo('')).toBe('');
    });
  });

  describe('isItemSellable 序列号实物可售判定', () => {
    const baseItem = {
      ownership: 'company',
      custodyStatus: 'company',
      intendedUse: 'sale',
      qualityStatus: 'qualified',
      isAllocated: false,
      archivedAt: null,
    };

    it('标准在库待售合格品判定为可售', () => {
      expect(isItemSellable(baseItem)).toBe(true);
    });

    it('客户现场或供应商保管不可售', () => {
      expect(isItemSellable({ ...baseItem, custodyStatus: 'customer' })).toBe(false);
      expect(isItemSellable({ ...baseItem, custodyStatus: 'supplier' })).toBe(false);
      expect(isItemSellable({ ...baseItem, custodyStatus: 'in_transit' })).toBe(false);
    });

    it('样机或内部自用不可售', () => {
      expect(isItemSellable({ ...baseItem, intendedUse: 'demo' })).toBe(false);
      expect(isItemSellable({ ...baseItem, intendedUse: 'internal' })).toBe(false);
    });

    it('待检、维修、不合格、报废品质不可售', () => {
      expect(isItemSellable({ ...baseItem, qualityStatus: 'pending_inspection' })).toBe(false);
      expect(isItemSellable({ ...baseItem, qualityStatus: 'repair' })).toBe(false);
      expect(isItemSellable({ ...baseItem, qualityStatus: 'unqualified' })).toBe(false);
      expect(isItemSellable({ ...baseItem, qualityStatus: 'scrapped' })).toBe(false);
    });

    it('客户归属（如客户寄修机）不可售', () => {
      expect(isItemSellable({ ...baseItem, ownership: 'customer' })).toBe(false);
    });

    it('已归档实物不可售', () => {
      expect(isItemSellable({ ...baseItem, archivedAt: '2026-09-12T12:00:00Z' })).toBe(false);
    });

    it('已被有效供应分配锁定的实物不可售', () => {
      expect(isItemSellable({ ...baseItem, isAllocated: true })).toBe(false);
    });
  });

  describe('isBatchSellable 数量批次可售判定', () => {
    const baseBatch = {
      ownership: 'company',
      custodyStatus: 'company',
      intendedUse: 'sale',
      qualityStatus: 'qualified',
    };

    it('在库待售合格批次为可售', () => {
      expect(isBatchSellable(baseBatch)).toBe(true);
    });

    it('非待售或非合格批次为不可售', () => {
      expect(isBatchSellable({ ...baseBatch, qualityStatus: 'repair' })).toBe(false);
      expect(isBatchSellable({ ...baseBatch, intendedUse: 'demo' })).toBe(false);
    });
  });

  describe('calculateBatchAvailable 批次可用数量', () => {
    it('正确扣减占用数量且不返回负数', () => {
      expect(calculateBatchAvailable(10, 3)).toBe(7);
      expect(calculateBatchAvailable(10, 10)).toBe(0);
      expect(calculateBatchAvailable(5, 8)).toBe(0);
    });
  });
});

