import type { InventoryBacklogDetail } from '../schemas/inventory-aging';
import type {
  InventoryBacklogFactItem,
  InventoryFocusSettings,
  InventoryFocusResult,
} from '../schemas/inventory-aging';

export const DEFAULT_INVENTORY_FOCUS_SETTINGS: InventoryFocusSettings = {
  version: 0,
  minAgingDays: 180,
  minKnownValueCents: 5_000_000,
  overrides: [],
};

/** Called on raw stock costs before response redaction. Sales and demand are not vetoes. */
export function evaluateInventoryFocus(
  item: InventoryBacklogFactItem,
  settings: InventoryFocusSettings,
  canViewCost: boolean,
): InventoryFocusResult {
  const aged = summarizeInventoryAging(item.details, settings.minAgingDays);
  const decision = canViewCost
    ? (settings.overrides.find((entry) => entry.productId === item.productId)?.decision ?? 'auto')
    : 'auto';
  const result: InventoryFocusResult = {
    selected: false,
    status: 'unselected',
    decision,
    agedAvailableQuantity: aged.quantity,
    knownAgedValueCents: canViewCost ? aged.knownValueCents : null,
    unknownAgedCostQuantity: aged.unknownCostQuantity,
    reasons: [],
    warnings: [],
  };
  if (item.unallocatedDemandQuantity !== null && item.unallocatedDemandQuantity > 0)
    result.warnings.push(`已有${item.unallocatedDemandQuantity}件未锁货合同需求待核对`);
  if (aged.unknownCostQuantity > 0)
    result.warnings.push(`超龄库存中${aged.unknownCostQuantity}件成本待补，金额仅为已知部分`);
  if (item.issues.length > 0 || item.unallocatedDemandQuantity === null) {
    result.status = 'review';
    result.reasons.push('库存或合同数据待核对，暂不进入获客清单');
    result.warnings.push(...item.issues);
  } else if (item.availableQuantity <= 0) {
    result.status = 'unavailable';
    result.reasons.push('没有可用待售库存');
  } else if (!canViewCost) {
    result.status = 'review';
    result.reasons.push('无成本权限，仅查看数量与库龄');
  } else if (decision === 'exclude') {
    result.reasons.push('已人工取消重点关注');
  } else if (decision === 'include') {
    result.selected = true;
    result.reasons.push('已人工纳入重点关注');
    if (aged.quantity === 0)
      result.warnings.push('可用库存尚未达到关注库龄（人工关注）');
  } else if (
    aged.quantity > 0 &&
    aged.knownValueCents !== null &&
    aged.knownValueCents >= settings.minKnownValueCents
  ) {
    result.selected = true;
    result.reasons.push(
      `有${aged.quantity}件可用库存达到${settings.minAgingDays}天，已知成本达到关注金额`,
    );
  } else if (aged.unknownCostQuantity > 0) {
    result.status = 'review';
    result.reasons.push('超龄库存成本不完整，暂不能确认是否达到关注金额');
  } else {
    result.reasons.push(
      aged.quantity > 0 ? '有超龄库存，尚未达到关注金额' : '可用库存尚未达到关注库龄',
    );
  }
  if (result.selected) result.status = 'selected';
  if ((item.issues.length > 0 || item.availableQuantity <= 0) && decision === 'include')
    result.warnings.push('此前人工纳入的选择已保留，本次因库存状态暂停入选');
  return result;
}

/** One valuation rule for local analysis, product totals, and system search seeds. */
export function summarizeInventoryAging(
  details: readonly InventoryBacklogDetail[],
  minDays?: number,
  maxDays = Infinity,
) {
  let quantity = 0;
  let knownValueCents: number | null = 0;
  let unknownCostQuantity = 0;
  for (const detail of details) {
    if (
      minDays !== undefined &&
      (detail.agingDays === null || detail.agingDays < minDays || detail.agingDays >= maxDays)
    )
      continue;
    quantity += detail.availableQuantity;
    if (detail.unitCostCents === null) knownValueCents = null;
    else if (detail.unitCostCents > 0) {
      if (knownValueCents !== null)
        knownValueCents += detail.availableQuantity * detail.unitCostCents;
    } else unknownCostQuantity += detail.availableQuantity;
  }
  if (
    !Number.isSafeInteger(quantity) ||
    (knownValueCents !== null && !Number.isSafeInteger(knownValueCents))
  ) {
    throw new RangeError('库存数量或货值超出安全计算范围');
  }
  return { quantity, knownValueCents, unknownCostQuantity };
}
