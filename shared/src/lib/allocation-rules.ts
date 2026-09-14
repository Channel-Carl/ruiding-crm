import type { InventoryCustodyStatus, InventoryIntendedUse, InventoryOwnership, InventoryQualityStatus } from '../enums/inventory';

export interface ContractItemSupplyGapCalculationInput {
  contractQuantity: number;
  deliveredQuantity: number;
  activeOnHandAllocated: number;
  activePurchaseAllocated: number;
  hasConfiguredProduct: boolean;
}

export interface ContractItemSupplyGapCalculationResult {
  hasConfiguredProduct: boolean;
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
    deliveredQuantity,
    activeOnHandAllocated,
    activePurchaseAllocated,
    hasConfiguredProduct,
  } = input;

  const totalAllocated = activeOnHandAllocated + activePurchaseAllocated;

  if (!hasConfiguredProduct) {
    return {
      hasConfiguredProduct: false,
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
    contractQuantity - deliveredQuantity,
  );
  const openGap = Math.max(0, pendingFulfillment - totalAllocated);

  return {
    hasConfiguredProduct: true,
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
