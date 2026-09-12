export interface CostAllocationTarget {
  targetType: 'inventory_item' | 'inventory_batch';
  targetId: number;
  inventoryItemId?: number;
  inventoryBatchId?: number;
  baseAmountCents: number;
}

export interface AllocatedEntry {
  targetType: 'inventory_item' | 'inventory_batch';
  inventoryItemId?: number;
  inventoryBatchId?: number;
  allocatedCnyCents: number;
}

/**
 * 最大余数法费用分摊：保证分摊合计严格等于费用总额（精确到分）
 */
export function allocateCostByRatio(
  totalCostCnyCents: number,
  targets: CostAllocationTarget[],
): AllocatedEntry[] {
  if (totalCostCnyCents < 0) {
    throw new Error('分摊总费用必须非负');
  }
  if (targets.length === 0) {
    throw new Error('分摊目标不能为空');
  }

  const totalBase = targets.reduce((sum, t) => sum + t.baseAmountCents, 0);
  if (totalBase <= 0) {
    throw new Error('基数为零时禁止自动比例分摊，必须人工逐项分配');
  }

  const exactAllocations = targets.map((t, index) => {
    const rawCents = BigInt(totalCostCnyCents) * BigInt(t.baseAmountCents);
    const floorCents = Number(rawCents / BigInt(totalBase));
    const remainder = Number(rawCents % BigInt(totalBase));
    return {
      index,
      target: t,
      floorCents,
      remainder,
    };
  });

  const sumFloor = exactAllocations.reduce((acc, curr) => acc + curr.floorCents, 0);
  const remainingCents = totalCostCnyCents - sumFloor;

  // 按余数降序排列，相同余数按原始索引稳定排序
  const sorted = [...exactAllocations].sort((a, b) => {
    if (b.remainder !== a.remainder) {
      return b.remainder - a.remainder;
    }
    return a.index - b.index;
  });

  for (let i = 0; i < remainingCents; i++) {
    const item = sorted[i];
    if (item) {
      item.floorCents += 1;
    }
  }

  exactAllocations.sort((a, b) => a.index - b.index);

  return exactAllocations.map((item) => ({
    targetType: item.target.targetType,
    inventoryItemId: item.target.inventoryItemId,
    inventoryBatchId: item.target.inventoryBatchId,
    allocatedCnyCents: item.floorCents,
  }));
}
