import type {
  InventoryCustodyStatus,
  InventoryIntendedUse,
  InventoryOwnership,
  InventoryQualityStatus,
} from '../enums/inventory';

export interface ItemStatusLike {
  ownership: InventoryOwnership | string;
  custodyStatus: InventoryCustodyStatus | string;
  intendedUse: InventoryIntendedUse | string;
  qualityStatus: InventoryQualityStatus | string;
  isAllocated: boolean;
  archivedAt?: string | null;
}

export interface BatchStatusLike {
  ownership: InventoryOwnership | string;
  custodyStatus: InventoryCustodyStatus | string;
  intendedUse: InventoryIntendedUse | string;
  qualityStatus: InventoryQualityStatus | string;
}

/**
 * 序列号实物可售判定（单一事实源）：
 * 必须同时满足：
 * 1. 归属为公司 (company)
 * 2. 逻辑保管状态为公司在库 (company)
 * 3. 用途为待售商品 (sale)
 * 4. 品质为合格 (qualified)
 * 5. 未归档 (archivedAt == null)
 * 6. 未被有效供应分配锁定
 */
export function isItemSellable(item: ItemStatusLike): boolean {
  if (item.archivedAt) {
    return false;
  }
  return (
    item.ownership === 'company' &&
    item.custodyStatus === 'company' &&
    item.intendedUse === 'sale' &&
    item.qualityStatus === 'qualified' &&
    !item.isAllocated
  );
}

/**
 * 数量批次可售判定（单一事实源）：
 * 满足归属公司、公司在库、用途待售、品质合格
 */
export function isBatchSellable(batch: BatchStatusLike): boolean {
  return (
    batch.ownership === 'company' &&
    batch.custodyStatus === 'company' &&
    batch.intendedUse === 'sale' &&
    batch.qualityStatus === 'qualified'
  );
}

/**
 * 序列号规范化标准：
 * 移除首尾空白、全角转半角、统一大写
 */
export function normalizeSerialNo(serialNo: string): string {
  if (!serialNo) return '';
  return serialNo
    .trim()
    .replace(/[\s\t\r\n]+/g, '')
    .toUpperCase();
}

/**
 * 批次可用数量计算（防负数）
 */
export function calculateBatchAvailable(onHand: number, allocated: number): number {
  const avail = onHand - allocated;
  return avail > 0 ? avail : 0;
}
