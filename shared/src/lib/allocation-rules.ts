import type { InventoryCustodyStatus, InventoryIntendedUse, InventoryOwnership, InventoryQualityStatus } from '../enums/inventory';

export interface ContractItemSupplyGapCalculationInput {
  contractQuantity: number;
  baselineFulfilledQuantity: number | null;
  deliveredQuantity: number;
  activeOnHandAllocated: number;
  activePurchaseAllocated: number;
  hasConfiguredProduct: boolean;
}

export interface ContractItemSupplyGapCalculationResult {
  hasConfiguredProduct: boolean;
  baselineStatus: 'verified' | 'unverified';
  pendingFulfillmentQuantity: number | null;
  activeOnHandAllocated: number;
  activePurchaseAllocated: number;
  totalAllocatedQuantity: number;
  openGapQuantity: number | null;
  isFullyCovered: boolean;
}

export function calculateContractItemSupplyGap(
  input: ContractItemSupplyGapCalculationInput,
): ContractItemSupplyGapCalculationResult {
  const {
    contractQuantity,
    baselineFulfilledQuantity,
    deliveredQuantity,
    activeOnHandAllocated,
    activePurchaseAllocated,
    hasConfiguredProduct,
  } = input;

  const totalAllocated = activeOnHandAllocated + activePurchaseAllocated;

  if (!hasConfiguredProduct) {
    return {
      hasConfiguredProduct: false,
      baselineStatus: baselineFulfilledQuantity !== null ? 'verified' : 'unverified',
      pendingFulfillmentQuantity: null,
      activeOnHandAllocated,
      activePurchaseAllocated,
      totalAllocatedQuantity: totalAllocated,
      openGapQuantity: null,
      isFullyCovered: false,
    };
  }

  if (baselineFulfilledQuantity === null) {
    return {
      hasConfiguredProduct: true,
      baselineStatus: 'unverified',
      pendingFulfillmentQuantity: null,
      activeOnHandAllocated,
      activePurchaseAllocated,
      totalAllocatedQuantity: totalAllocated,
      openGapQuantity: null,
      isFullyCovered: false,
    };
  }

  const pendingFulfillment = Math.max(
    0,
    contractQuantity - baselineFulfilledQuantity - deliveredQuantity,
  );
  const openGap = Math.max(0, pendingFulfillment - totalAllocated);

  return {
    hasConfiguredProduct: true,
    baselineStatus: 'verified',
    pendingFulfillmentQuantity: pendingFulfillment,
    activeOnHandAllocated,
    activePurchaseAllocated,
    totalAllocatedQuantity: totalAllocated,
    openGapQuantity: openGap,
    isFullyCovered: openGap === 0 && pendingFulfillment <= totalAllocated,
  };
}

export function isItemDeliverableForContract(item: {
  ownership: InventoryOwnership;
  custodyStatus: InventoryCustodyStatus;
  intendedUse: InventoryIntendedUse;
  qualityStatus: InventoryQualityStatus;
}): boolean {
  return (
    item.ownership === 'company' &&
    item.custodyStatus === 'company' &&
    item.intendedUse === 'sale' &&
    item.qualityStatus === 'qualified'
  );
}
