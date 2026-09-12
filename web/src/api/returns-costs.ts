import { apiRequest } from './client';
import type {
  AllocateCostInput,
  CompleteSalesReturnInput,
  ConfirmCostInput,
  CreateCostComponentInput,
  CreateInventoryAdjustmentInput,
  CreateOpeningBalanceInput,
  CreatePurchaseReturnInput,
  CreateSalesReturnInput,
  InspectSalesReturnInput,
  QueryInventoryAdjustmentInput,
  QueryOpeningBalanceInput,
  QueryPurchaseReturnInput,
  QuerySalesReturnInput,
  ShipPurchaseReturnInput,
} from '@ruiding/shared';

// 1. 销售退回
export async function fetchSalesReturns(query: Partial<QuerySalesReturnInput> = {}) {
  const searchParams = new URLSearchParams();
  if (query.contractId) searchParams.set('contractId', String(query.contractId));
  if (query.status) searchParams.set('status', query.status);
  if (query.page) searchParams.set('page', String(query.page));
  if (query.pageSize) searchParams.set('pageSize', String(query.pageSize));

  const qs = searchParams.toString();
  return apiRequest<{ items: any[]; total: number; page: number; pageSize: number }>(
    `/api/v1/sales-returns${qs ? `?${qs}` : ''}`,
  );
}

export async function fetchSalesReturn(id: number) {
  return apiRequest<{ order: any; items: any[] }>(`/api/v1/sales-returns/${id}`);
}

export async function createSalesReturn(input: CreateSalesReturnInput) {
  return apiRequest<{ id: number; returnNo: string }>('/api/v1/sales-returns', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function receiveSalesReturn(id: number) {
  return apiRequest<{ success: boolean }>(`/api/v1/sales-returns/${id}/receive`, {
    method: 'POST',
  });
}

export async function inspectSalesReturn(id: number, input: InspectSalesReturnInput) {
  return apiRequest<{ success: boolean }>(`/api/v1/sales-returns/${id}/inspect`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function completeSalesReturn(id: number, input: CompleteSalesReturnInput) {
  return apiRequest<{ success: boolean }>(`/api/v1/sales-returns/${id}/complete`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

// 2. 采购退货
export async function fetchPurchaseReturns(query: Partial<QueryPurchaseReturnInput> = {}) {
  const searchParams = new URLSearchParams();
  if (query.supplierId) searchParams.set('supplierId', String(query.supplierId));
  if (query.page) searchParams.set('page', String(query.page));
  if (query.pageSize) searchParams.set('pageSize', String(query.pageSize));

  const qs = searchParams.toString();
  return apiRequest<{ items: any[]; total: number; page: number; pageSize: number }>(
    `/api/v1/purchase-returns${qs ? `?${qs}` : ''}`,
  );
}

export async function fetchPurchaseReturn(id: number) {
  return apiRequest<{ order: any; items: any[] }>(`/api/v1/purchase-returns/${id}`);
}

export async function createPurchaseReturn(input: CreatePurchaseReturnInput) {
  return apiRequest<{ id: number; returnNo: string }>('/api/v1/purchase-returns', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function shipPurchaseReturn(id: number, input: ShipPurchaseReturnInput) {
  return apiRequest<{ success: boolean }>(`/api/v1/purchase-returns/${id}/ship`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

// 3. 库存调整（管理员）
export async function fetchInventoryAdjustments(query: Partial<QueryInventoryAdjustmentInput> = {}) {
  const searchParams = new URLSearchParams();
  if (query.adjustmentType) searchParams.set('adjustmentType', query.adjustmentType);
  if (query.page) searchParams.set('page', String(query.page));
  if (query.pageSize) searchParams.set('pageSize', String(query.pageSize));

  const qs = searchParams.toString();
  return apiRequest<{ items: any[]; total: number; page: number; pageSize: number }>(
    `/api/v1/inventory-adjustments${qs ? `?${qs}` : ''}`,
  );
}

export async function createInventoryAdjustment(input: CreateInventoryAdjustmentInput) {
  return apiRequest<{ id: number; adjustmentNo: string }>('/api/v1/inventory-adjustments', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

// 4. 期初登记
export async function fetchOpeningBalances(query: Partial<QueryOpeningBalanceInput> = {}) {
  const searchParams = new URLSearchParams();
  if (query.productId) searchParams.set('productId', String(query.productId));
  if (query.page) searchParams.set('page', String(query.page));
  if (query.pageSize) searchParams.set('pageSize', String(query.pageSize));

  const qs = searchParams.toString();
  return apiRequest<{ items: any[]; total: number; page: number; pageSize: number }>(
    `/api/v1/inventory/opening-balances${qs ? `?${qs}` : ''}`,
  );
}

export async function createOpeningBalance(input: CreateOpeningBalanceInput) {
  return apiRequest<{ id: number }>('/api/v1/inventory/opening-balances', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function confirmOpeningBalance(id: number) {
  return apiRequest<{ success: boolean }>(`/api/v1/inventory/opening-balances/${id}/confirm`, {
    method: 'POST',
  });
}

// 5. 成本管理与分摊
export async function fetchCostComponents(params: { purchaseOrderId?: number; goodsReceiptId?: number; deliveryOrderId?: number } = {}) {
  const searchParams = new URLSearchParams();
  if (params.purchaseOrderId) searchParams.set('purchaseOrderId', String(params.purchaseOrderId));
  if (params.goodsReceiptId) searchParams.set('goodsReceiptId', String(params.goodsReceiptId));
  if (params.deliveryOrderId) searchParams.set('deliveryOrderId', String(params.deliveryOrderId));

  const qs = searchParams.toString();
  return apiRequest<any[]>(`/api/v1/supply-costs/components${qs ? `?${qs}` : ''}`);
}

export async function createCostComponent(input: CreateCostComponentInput) {
  return apiRequest<{ id: number }>('/api/v1/supply-costs/components', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function fetchCostAllocations(costComponentId: number) {
  return apiRequest<any[]>(`/api/v1/supply-costs/allocation-versions?costComponentId=${costComponentId}`);
}

export async function createCostAllocation(input: AllocateCostInput) {
  return apiRequest<{ id: number; versionNumber: number }>('/api/v1/supply-costs/allocation-versions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function confirmCost(input: ConfirmCostInput) {
  return apiRequest<{ id: number }>('/api/v1/supply-costs/confirmations', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
