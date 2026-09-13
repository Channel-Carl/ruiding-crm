import { apiRequest, buildQuery } from './client';
import type {
  CreateGoodsReceiptInput,
  CreateLogisticsBatchInput,
  CreatePurchaseOrderInput,
  OrderPurchaseOrderInput,
  CancelPurchaseOrderInput,
  CancelPurchaseOrderItemQuantityInput,
  ChangePurchaseOrderItemPriceInput,
  PurchaseOrderQuery,
  UpdateLogisticsBatchInput,
  ReverseGoodsReceiptInput,
} from '@ruiding/shared';

export interface PurchaseOrderListItem {
  id: number;
  order_no: string;
  supplier_id: number;
  supplier_name: string;
  currency?: string;
  fx_rate?: number;
  status: string;
  total_amount_cents?: number;
  owner_account_id: number;
  owner_name: string;
  order_date: string | null;
  expected_delivery_date: string | null;
  is_direct_ship: number;
  direct_contract_id: number | null;
  remark: string | null;
  row_version: number;
  created_at: string;
}

export interface PurchaseOrderDetailData {
  order: PurchaseOrderListItem;
  items: Array<{
    id: number;
    purchase_order_id: number;
    product_id: number;
    product_name: string;
    product_brand: string;
    product_model: string;
    inventory_mode: string;
    ordered_quantity: number;
    cancelled_quantity: number;
    received_quantity: number;
    unit_price_cents?: number;
    total_price_cents?: number;
    currency?: string;
    fx_rate?: number;
    expected_date: string | null;
    remark: string | null;
  }>;
  logisticsBatches: Array<{
    id: number;
    batch_no: string;
    carrier_name: string | null;
    tracking_no: string | null;
    is_cross_border: number;
    shipped_date: string | null;
    estimated_arrival_date: string | null;
    actual_arrival_date: string | null;
    status: string;
    remark: string | null;
  }>;
  goodsReceipts: Array<{
    id: number;
    receipt_no: string;
    receipt_date: string;
    status: string;
    received_by_name: string;
    remark: string | null;
    created_at: string;
    row_version: number;
  }>;
}

export async function listPurchaseOrders(
  query: PurchaseOrderQuery,
): Promise<{ items: PurchaseOrderListItem[]; total: number }> {
  const qs = buildQuery({
    page: query.page,
    pageSize: query.pageSize,
    supplierId: query.supplierId,
    status: query.status,
    q: query.q,
  });
  return apiRequest(`/api/v1/purchase-orders${qs}`);
}

export async function getPurchaseOrder(id: number): Promise<PurchaseOrderDetailData> {
  return apiRequest(`/api/v1/purchase-orders/${id}`);
}

export async function createPurchaseOrder(
  input: CreatePurchaseOrderInput,
): Promise<{ id: number }> {
  return apiRequest('/api/v1/purchase-orders', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function orderPurchaseOrder(
  id: number,
  input: OrderPurchaseOrderInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/purchase-orders/${id}/order`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function cancelPurchaseOrder(
  id: number,
  input: CancelPurchaseOrderInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/purchase-orders/${id}/cancel`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function closePurchaseOrder(
  id: number,
  rowVersion: number,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/purchase-orders/${id}/close`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function createLogisticsBatch(
  poId: number,
  input: Partial<CreateLogisticsBatchInput>,
): Promise<{ id: number }> {
  return apiRequest(`/api/v1/purchase-orders/${poId}/logistics`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateLogisticsBatch(
  id: number,
  input: UpdateLogisticsBatchInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/purchase-logistics-batches/${id}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function createGoodsReceipt(
  input: CreateGoodsReceiptInput,
): Promise<{ id: number }> {
  return apiRequest('/api/v1/goods-receipts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function confirmGoodsReceipt(
  receiptId: number,
  items: Array<{
    goodsReceiptItemId?: number;
    purchaseOrderItemId: number;
    serialNos?: string[];
    batchNo?: string;
  }>,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/goods-receipts/${receiptId}/confirm`, {
    method: 'POST',
    body: JSON.stringify({ items }),
  });
}

export async function cancelPurchaseOrderItemQuantity(
  purchaseOrderId: number,
  itemId: number,
  input: CancelPurchaseOrderItemQuantityInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/purchase-orders/${purchaseOrderId}/items/${itemId}/cancel-quantity`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function changePurchaseOrderItemPrice(
  purchaseOrderId: number,
  itemId: number,
  input: ChangePurchaseOrderItemPriceInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/purchase-orders/${purchaseOrderId}/items/${itemId}/change-price`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function reverseGoodsReceipt(
  receiptId: number,
  input: ReverseGoodsReceiptInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/goods-receipts/${receiptId}/reverse`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
