import type { InventoryBacklogDetail } from '../schemas/inventory-aging';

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
