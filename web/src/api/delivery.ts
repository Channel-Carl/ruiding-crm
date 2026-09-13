import { apiRequest, buildQuery } from './client';
import type {
  CancelDeliveryOrderInput,
  CreateDeliveryOrderInput,
  DeliveryOrderQuery,
  ReceiveDeliveryOrderInput,
  ReadyDeliveryOrderInput,
  ReverseDeliveryOrderInput,
  ShipDeliveryOrderInput,
  UpdateDeliveryOrderInput,
} from '@ruiding/shared';

export interface DeliveryOrderListItem {
  id: number;
  delivery_no: string;
  contract_id: number;
  contract_no?: string;
  contract_title?: string;
  status: string;
  shipped_date: string | null;
  carrier_name: string | null;
  tracking_no: string | null;
  recipient_name: string | null;
  recipient_phone: string | null;
  shipping_address: string | null;
  is_direct_ship: number;
  direct_purchase_order_id: number | null;
  remark: string | null;
  row_version: number;
  created_at: string;
}

export interface DeliveryOrderDetailData {
  order: DeliveryOrderListItem;
  items: Array<{
    id: number;
    delivery_order_id: number;
    contract_item_id: number;
    contract_item_seq?: number;
    brand_snapshot?: string;
    model_snapshot?: string;
    description?: string;
    inventory_item_id: number | null;
    serial_no?: string | null;
    inventory_batch_id: number | null;
    batch_no?: string | null;
    target_asset_id: number | null;
    quantity: number;
    received_quantity: number;
    created_at: string;
    updated_at: string;
  }>;
  receipts: Array<{
    id: number;
    receipt_date: string;
    recipient_sign_name: string | null;
    notes: string | null;
    created_by_account_name?: string;
    created_at: string;
    items: Array<{ delivery_item_id: number; received_quantity: number }>;
  }>;
  reversal: {
    reason: string;
    reversed_by_account_name?: string;
    created_at: string;
  } | null;
}

export async function listDeliveryOrders(
  query: DeliveryOrderQuery,
): Promise<{ items: DeliveryOrderListItem[]; total: number }> {
  const qs = buildQuery({
    page: query.page,
    pageSize: query.pageSize,
    contractId: query.contractId,
    status: query.status,
    q: query.q,
  });
  return apiRequest(`/api/v1/deliveries${qs}`);
}

export async function getDeliveryOrder(id: number): Promise<DeliveryOrderDetailData> {
  return apiRequest(`/api/v1/deliveries/${id}`);
}

export async function createDeliveryOrder(
  input: CreateDeliveryOrderInput,
): Promise<{ id: number; deliveryNo: string }> {
  return apiRequest('/api/v1/deliveries', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateDeliveryOrder(
  id: number,
  input: UpdateDeliveryOrderInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/deliveries/${id}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function shipDeliveryOrder(
  id: number,
  input: ShipDeliveryOrderInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/deliveries/${id}/ship`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function readyDeliveryOrder(
  id: number,
  input: ReadyDeliveryOrderInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/deliveries/${id}/ready`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function receiveDeliveryOrder(
  id: number,
  input: ReceiveDeliveryOrderInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/deliveries/${id}/receive`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function cancelDeliveryOrder(
  id: number,
  input: CancelDeliveryOrderInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/deliveries/${id}/cancel`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function reverseDeliveryOrder(
  id: number,
  input: ReverseDeliveryOrderInput,
): Promise<{ ok: boolean }> {
  return apiRequest(`/api/v1/deliveries/${id}/reverse`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
