import { describe, expect, it } from 'vitest';
import type { InventoryProductAvailability } from '@ruiding/shared';
import {
  inventoryProductLocation,
  matchesInventoryProduct,
} from '../../web/src/modules/acquisition/utils/inventory';

const product: InventoryProductAvailability = {
  productId: 9,
  brand: 'ACCLIMA',
  model: 'TDR-315N',
  productName: '土壤水分传感器',
  specification: '',
  unit: '个',
  inventoryMode: 'batch',
  availableQuantity: 4,
};

describe('获客匹配库存', () => {
  it('支持完整型号、大小写/空白/全角差异、精确品名及品牌加品名', () => {
    for (const name of [
      'TDR-315N 土壤五参数传感器',
      'ＡＣＣＬＩＭＡ tdr-315n 土壤传感器',
      '土壤水分传感器',
      'ACCLIMA 土壤水分传感器',
    ]) {
      expect(matchesInventoryProduct(name, product), name).toBe(true);
    }
    expect(
      matchesInventoryProduct('Haglof树木生长锥', {
        ...product,
        brand: 'Haglof',
        model: 'CO400-5.15',
        productName: '树木生长锥',
      }),
    ).toBe(true);
  });

  it('不按用途、相似名称、型号前缀/后缀或不同品牌猜配', () => {
    for (const name of [
      '土壤监测系统',
      'TDR-315 土壤传感器',
      'XTDR-315N传感器',
      'TDR-315N2传感器',
      'TDR-315N-Pro传感器',
      'OtherBrand TDR-315N传感器',
    ]) {
      expect(matchesInventoryProduct(name, product), name).toBe(false);
    }
    expect(matchesInventoryProduct('土壤监测仪', { ...product, model: '' })).toBe(false);
  });

  it('链接按产品ID和库存轨道定位展开，同型号不同规格不合并', () => {
    expect(inventoryProductLocation(product)).toEqual({
      path: '/inventory',
      query: { tab: 'batch', productId: '9', sellableOnly: 'true', expand: 'true' },
    });
    expect(
      inventoryProductLocation({ ...product, productId: 10, inventoryMode: 'serial' }).query,
    ).toEqual({ tab: 'serial', productId: '10', sellableOnly: 'true', expand: 'true' });
  });
});
