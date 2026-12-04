import { apiRequest, buildQuery } from './client';
import type {
  CorrectSerialRequest,
  CreateOpeningBalanceInput,
  InventoryBatchDetailPublic,
  InventoryBatchGroupListResponse,
  InventoryBatchListQuery,
  InventoryBatchPublic,
  InventoryItemListQuery,
  InventoryItemPublic,
  InventoryMovementListQuery,
  InventoryMovementPublic,
  OpeningBalanceListResponse,
  InventoryProductAvailability,
  InventoryBacklogQuery,
  InventoryBacklogResponse,
  InventoryBacklogTargetsResponse,
  UpdateInventoryFocusSettings,
  UpdateInventoryFocusDecision,
} from '@ruiding/shared';

export const inventoryProductAvailability = () =>
  apiRequest<InventoryProductAvailability[]>('/api/v1/inventory/availability');

export const getInventoryBacklog = (query: InventoryBacklogQuery) =>
  apiRequest<InventoryBacklogResponse>(
    `/api/v1/inventory/backlog${buildQuery({
      salesWindowMonths: query.salesWindowMonths,
      overdueAllocationDays: query.overdueAllocationDays,
    })}`,
  );

export const getInventoryBacklogTargets = () =>
  apiRequest<InventoryBacklogTargetsResponse>('/api/v1/inventory/backlog/targets');

export const updateInventoryFocusSettings = (input: UpdateInventoryFocusSettings) =>
  apiRequest<InventoryBacklogResponse>('/api/v1/inventory/backlog/settings', {
    method: 'PUT',
    body: JSON.stringify(input),
  });

export const updateInventoryFocusDecision = (
  productId: number,
  input: UpdateInventoryFocusDecision,
) =>
  apiRequest<InventoryBacklogResponse>(`/api/v1/inventory/backlog/focus/${productId}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });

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
    sort: query.sort,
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

function batchListQueryString(query: InventoryBatchListQuery): string {
  return buildQuery({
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
}

export async function listInventoryBatches(
  query: InventoryBatchListQuery,
): Promise<{ items: InventoryBatchPublic[]; total: number }> {
  return apiRequest(`/api/v1/inventory/batches${batchListQueryString(query)}`);
}

export async function listInventoryBatchGroups(
  query: InventoryBatchListQuery,
): Promise<InventoryBatchGroupListResponse> {
  return apiRequest(`/api/v1/inventory/batch-groups${batchListQueryString(query)}`);
}

export async function getInventoryBatch(
  id: number,
  signal?: AbortSignal,
): Promise<InventoryBatchDetailPublic> {
  return apiRequest(`/api/v1/inventory/batches/${id}`, { signal });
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

export async function listOpeningBalances(query: {
  productId?: number;
  page?: number;
  pageSize?: number;
}): Promise<OpeningBalanceListResponse> {
  const qs = buildQuery({
    productId: query.productId,
    page: query.page,
    pageSize: query.pageSize,
  });
  return apiRequest(`/api/v1/inventory/opening-balances${qs}`);
}

export async function createOpeningBalance(
  payload: CreateOpeningBalanceInput,
): Promise<{ id: number }> {
  return apiRequest('/api/v1/inventory/opening-balances', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function confirmOpeningBalance(
  id: number,
  payload: { serialNos?: string[] } = {},
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/inventory/opening-balances/${id}/confirm`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
