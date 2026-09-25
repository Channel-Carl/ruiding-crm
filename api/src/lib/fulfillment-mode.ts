export type FulfillmentMode = 'serial' | 'batch' | 'quantity_only';

/**
 * 合同明细的履约方式。序列号实物与数量批次必须走库存出库；非库存品（服务/运费等）
 * 只按数量交付，不产生出库流水，也没有库存直接成本。历史未配置库存方式的产品沿用
 * 发货链路口径：按是否自动建设备档案区分。
 */
export function fulfillmentMode(
  inventoryMode: string | null | undefined,
  createsCustomerAsset: number | boolean | null | undefined,
): FulfillmentMode {
  if (inventoryMode === 'serial') return 'serial';
  if (inventoryMode === 'batch') return 'batch';
  if (inventoryMode === 'none') return 'quantity_only';
  return createsCustomerAsset === 1 || createsCustomerAsset === true ? 'serial' : 'quantity_only';
}
