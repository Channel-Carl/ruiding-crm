import { apiRequest, buildQuery } from './client';
import type {
  CorrectSerialRequest,
  DirectInitialStockInRequest,
  InventoryBatchListQuery,
  InventoryBatchPublic,
  InventoryItemListQuery,
  InventoryItemPublic,
  InventoryMovementListQuery,
  InventoryMovementPublic,
} from '@ruiding/shared';

export async function listInventoryItems(
  query: InventoryItemListQuery,
): Promise<{ items: InventoryItemPublic[]; total: number }> {
  const qs = buildQuery({
    page: query.page,
    pageSize: query.pageSize,
    q: query.q,
    productId: query.productId,
    supplierId: query.supplierId,
    ownership: query.ownership,
    custodyStatus: query.custodyStatus,
    intendedUse: query.intendedUse,
    qualityStatus: query.qualityStatus,
    sellableOnly: query.sellableOnly,
    includeArchived: query.includeArchived,
  });
  return apiRequest(`/api/v1/inventory/items${qs}`);
}

export async function getInventoryItem(id: number): Promise<{
  item: InventoryItemPublic;
  serialHistory: Array<{
    id: number;
    previousSerialNo: string;
    newSerialNo: string;
    reason: string;
    changedByAccountId: number;
    changedByAccountName?: string;
    createdAt: string;
  }>;
}> {
  return apiRequest(`/api/v1/inventory/items/${id}`);
}

export async function correctItemSerial(
  id: number,
  payload: CorrectSerialRequest,
): Promise<InventoryItemPublic> {
  return apiRequest(`/api/v1/inventory/items/${id}/correct-serial`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listInventoryBatches(
  query: InventoryBatchListQuery,
): Promise<{ items: InventoryBatchPublic[]; total: number }> {
  const qs = buildQuery({
    page: query.page,
    pageSize: query.pageSize,
    q: query.q,
    productId: query.productId,
    supplierId: query.supplierId,
    ownership: query.ownership,
    custodyStatus: query.custodyStatus,
    qualityStatus: query.qualityStatus,
    sellableOnly: query.sellableOnly,
  });
  return apiRequest(`/api/v1/inventory/batches${qs}`);
}

export async function getInventoryBatch(id: number): Promise<InventoryBatchPublic> {
  return apiRequest(`/api/v1/inventory/batches/${id}`);
}

export async function verifyBatchBalance(id: number): Promise<{
  batchId: number;
  currentOnHand: number;
  reconstructedBalance: number;
  isConsistent: boolean;
}> {
  return apiRequest(`/api/v1/inventory/batches/${id}/verify-balance`);
}

export async function listInventoryMovements(
  query: InventoryMovementListQuery,
): Promise<{ items: InventoryMovementPublic[]; total: number }> {
  const qs = buildQuery({
    page: query.page,
    pageSize: query.pageSize,
    inventoryItemId: query.inventoryItemId,
    inventoryBatchId: query.inventoryBatchId,
    movementType: query.movementType,
    referenceType: query.referenceType,
  });
  return apiRequest(`/api/v1/inventory/movements${qs}`);
}

export async function initialStockIn(
  payload: DirectInitialStockInRequest,
): Promise<{ success: boolean; createdItemIds: number[]; createdBatchIds: number[] }> {
  return apiRequest('/api/v1/inventory/initial-stock-in', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

