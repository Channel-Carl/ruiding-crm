export interface LandedCostItemInput {
  id?: number;
  quantity: number;
  rmbUnitPriceCents: number;
}

export interface LandedCostItemOutput {
  id?: number;
  quantity: number;
  rmbUnitPriceCents: number;
  allocatedOtherCostCents: number;
  landedUnitPriceCents: number;
  totalLandedCostCents: number;
}

/**
 * 将整单其他成本（如运费、关税，分）按各明细行商品金额比例分摊到各行产品中，
 * 计算出各明细行的分摊其他成本与到岸单价（分）。
 */
export function calculateLandedCosts(
  items: LandedCostItemInput[],
  totalOtherCostCents: number,
): LandedCostItemOutput[] {
  if (items.length === 0) return [];
  const otherCost = Math.max(0, Math.round(totalOtherCostCents || 0));

  const lineAmounts = items.map((it) => Math.max(0, it.quantity) * Math.max(0, it.rmbUnitPriceCents));
  const sumAmount = lineAmounts.reduce((acc, cur) => acc + cur, 0);
  const totalQty = items.reduce((acc, cur) => acc + Math.max(0, cur.quantity), 0);

  if (otherCost === 0) {
    return items.map((it) => ({
      id: it.id,
      quantity: it.quantity,
      rmbUnitPriceCents: it.rmbUnitPriceCents,
      allocatedOtherCostCents: 0,
      landedUnitPriceCents: it.rmbUnitPriceCents,
      totalLandedCostCents: it.quantity * it.rmbUnitPriceCents,
    }));
  }

  // 按金额比例分摊
  const allocatedShares: number[] = new Array<number>(items.length).fill(0);
  if (sumAmount > 0) {
    let allocatedSum = 0;
    for (let i = 0; i < items.length; i++) {
      const lineAmount = lineAmounts[i] ?? 0;
      const share = Math.floor((otherCost * lineAmount) / sumAmount);
      allocatedShares[i] = share;
      allocatedSum += share;
    }
    // 余数分给首行金额最大者
    const remainder = otherCost - allocatedSum;
    if (remainder > 0) {
      let maxIdx = 0;
      for (let i = 1; i < items.length; i++) {
        const curAmount = lineAmounts[i] ?? 0;
        const maxAmount = lineAmounts[maxIdx] ?? 0;
        if (curAmount > maxAmount) {
          maxIdx = i;
        }
      }
      allocatedShares[maxIdx] = (allocatedShares[maxIdx] ?? 0) + remainder;
    }
  } else if (totalQty > 0) {
    // 纯按数量平摊
    let allocatedSum = 0;
    for (let i = 0; i < items.length; i++) {
      const itQty = items[i]?.quantity ?? 0;
      const share = Math.floor((otherCost * itQty) / totalQty);
      allocatedShares[i] = share;
      allocatedSum += share;
    }
    const remainder = otherCost - allocatedSum;
    if (remainder > 0) {
      allocatedShares[0] = (allocatedShares[0] ?? 0) + remainder;
    }
  }

  return items.map((it, idx) => {
    const qty = Math.max(1, it.quantity);
    const allocatedOtherCost = allocatedShares[idx] ?? 0;
    const unitOtherCost = Math.round(allocatedOtherCost / qty);
    const landedUnitPriceCents = it.rmbUnitPriceCents + unitOtherCost;
    const totalLandedCostCents = it.quantity * it.rmbUnitPriceCents + allocatedOtherCost;
    return {
      id: it.id,
      quantity: it.quantity,
      rmbUnitPriceCents: it.rmbUnitPriceCents,
      allocatedOtherCostCents: allocatedOtherCost,
      landedUnitPriceCents,
      totalLandedCostCents,
    };
  });
}
