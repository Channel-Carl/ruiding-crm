import { apiRequest, buildQuery } from './client';
import type {
  CreateSupplyAllocationInput,
  ReleaseSupplyAllocationInput,
  ReassignSupplyAllocationInput,
  SupplyAllocationQuery,
  VerifyFulfillmentBaselineInput,
} from '@ruiding/shared';

export interface ContractItemSupplyOverview {
  contractItemId: number;
  contractId: number;
  seqNo: number;
  brandSnapshot: string;
  modelSnapshot: string;
  description: string;
  contractQuantity: number;
  hasConfiguredProduct: boolean;
  baselineStatus: 'verified' | 'unverified';
  pendingFulfillmentQuantity: number | null;
  activeOnHandAllocated: number;
  activePurchaseAllocated: number;
  totalAllocatedQuantity: number;
  openGapQuantity: number | null;
  isFullyCovered: boolean;
  baseline: {
    historicalFulfilledQuantity: number;
    evidenceNotes: string;
    verifiedAt: string;
    verifiedByName?: string;
  } | null;
  allocations: Array<{
    id: number;
    allocationSourceType: string;
    allocatedQuantity: number;
    inventoryItemId?: number;
    inventoryBatchId?: number;
    purchaseOrderItemId?: number;
    serialNo?: string;
    batchNo?: string;
    purchaseOrderNo?: string;
    createdAt: string;
  }>;
}

export async function getContractItemSupply(
  contractItemId: number,
): Promise<ContractItemSupplyOverview> {
  return apiRequest(`/api/v1/contract-items/${contractItemId}/supply`);
}

export async function getContractSupplyOverview(
  contractId: number,
): Promise<ContractItemSupplyOverview[]> {
  return apiRequest(`/api/v1/contracts/${contractId}/supply-overview`);
}

export async function verifyContractItemBaseline(
  contractItemId: number,
  input: VerifyFulfillmentBaselineInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/contract-items/${contractItemId}/fulfillment-baseline`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function createSupplyAllocation(
  input: CreateSupplyAllocationInput,
): Promise<{ id: number }> {
  return apiRequest('/api/v1/supply-allocations', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function releaseSupplyAllocation(
  allocationId: number,
  input: ReleaseSupplyAllocationInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/supply-allocations/${allocationId}/release`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function reassignSupplyAllocation(
  allocationId: number,
  input: ReassignSupplyAllocationInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/supply-allocations/${allocationId}/reassign`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function listSupplyAllocations(
  query: SupplyAllocationQuery,
): Promise<any[]> {
  const qs = buildQuery({
    contractItemId: query.contractItemId,
    allocationSourceType: query.allocationSourceType,
    status: query.status,
  });
  return apiRequest(`/api/v1/supply-allocations${qs}`);
}
