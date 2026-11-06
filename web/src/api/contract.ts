import type {
  ContractMargin,
  ContractListItem,
  ContractPublic,
  ContractCompletionCheck,
  ContractStats,
  InstallmentPublic,
  InstallmentWithDerived,
  ListResult,
  ReceiptPublic,
} from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export function getContractMargin(id: number, signal?: AbortSignal) {
  return apiRequest<ContractMargin>(`/api/v1/contracts/${id}/margin`, { signal });
}

export interface ContractDetail extends ContractPublic {
  opportunityIds: number[];
  parties: Array<{
    organizationUnitId: number;
    role: string;
    nameSnapshot: string;
    addressSnapshot: string | null;
    contactSnapshot: string | null;
  }>;
  items: Array<{
    id: number;
    seqNo: number;
    productId: number | null;
    brandSnapshot: string;
    modelSnapshot: string;
    description: string;
    quantity: number;
    unitPriceCents: number;
    amountCents: number;
    warrantyMonths: number;
    warrantyStartRule: string;
    specifiedWarrantyStartDate: string | null;
    requiredDeliveryDate: string | null;
    createsCustomerAsset?: boolean;
    shippedQuantity?: number;
    remainingQuantity?: number;
    lockedQuantity?: number;
  }>;
  installmentCount: number;
  derived: {
    itemTotalCents: number;
    plannedTotalCents: number;
    receivedTotalCents: number;
    outstandingCents: number;
    amountDifferenceCents: number | null;
    planDifferenceCents: number | null;
    missingRoles: string[];
  };
  warnings: string[];
  shipments?: Array<{
    id: number;
    deliveryNo: string;
    contractId: number;
    status: string;
    carrierName: string | null;
    trackingNo: string | null;
    shippedAt: string | null;
    recipientAddress: string | null;
    recipientContact: string | null;
    recipientPhone: string | null;
    remark: string | null;
    rowVersion: number;
    createdAt: string;
    updatedAt: string;
  }>;
}

export type ContractListResult = ListResult<ContractListItem>;

export async function listContracts(params: Record<string, unknown>, signal?: AbortSignal) {
  return apiRequest<ContractListResult>(`/api/v1/contracts${buildQuery(params)}`, { signal });
}

export async function getContractStats(signal?: AbortSignal) {
  return apiRequest<ContractStats>('/api/v1/contracts/stats', { signal });
}

export async function listContractReceivables(
  params: Record<string, unknown>,
  signal?: AbortSignal,
) {
  return apiRequest<{
    buyerExposure: import('@ruiding/shared').BuyerExposure[];
    items: import('@ruiding/shared').ContractReceivablePublic[];
    page: number;
    pageSize: number;
    total: number;
  }>(`/api/v1/contracts/receivables${buildQuery(params)}`, { signal });
}

export async function getContractReceivableSummary(signal?: AbortSignal) {
  return apiRequest<import('@ruiding/shared').ContractReceivableSummary>(
    '/api/v1/contracts/receivables/summary',
    { signal },
  );
}

export const contractDetailQueryKey = (id: number) => ['contracts', 'detail', id] as const;

export async function getContract(id: number, signal?: AbortSignal) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}`, { signal });
}

export async function getContractCompletionCheck(id: number) {
  return apiRequest<ContractCompletionCheck>(`/api/v1/contracts/${id}/completion-check`);
}

export async function createContract(input: Record<string, unknown>) {
  return apiRequest<ContractDetail>('/api/v1/contracts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function patchContract(id: number, input: Record<string, unknown>) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function putOpportunities(id: number, opportunityIds: number[], rowVersion: number) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/opportunities`, {
    method: 'PUT',
    body: JSON.stringify({ opportunityIds, rowVersion }),
  });
}

export async function putParties(id: number, parties: unknown[], rowVersion: number) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/parties`, {
    method: 'PUT',
    body: JSON.stringify({ parties, rowVersion }),
  });
}

export function updateContractItemDeliveryDate(
  id: number,
  itemId: number,
  body: {
    requiredDeliveryDate: string | null;
    reason: string;
    rowVersion: number;
  },
) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/items/${itemId}/delivery-date`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export async function putItems(id: number, items: unknown[], rowVersion: number) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/items`, {
    method: 'PUT',
    body: JSON.stringify({ items, rowVersion }),
  });
}

/** 已签署合同补挂产品：只写产品关联，不改数量与单价。 */
export async function linkContractItemProduct(
  id: number,
  itemId: number,
  productId: number,
  rowVersion: number,
) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/items/${itemId}/link-product`, {
    method: 'POST',
    body: JSON.stringify({ productId, rowVersion }),
  });
}

export async function updateWarranty(
  id: number,
  input: { warrantyStart: string | null; warrantyEnd: string | null; rowVersion: number },
) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/warranty`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function signContract(id: number, input: Record<string, unknown>) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/sign`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function startPerformance(id: number, rowVersion: number) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/start-performance`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function completeContract(id: number, input: Record<string, unknown>) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/complete`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function cancelContract(id: number, input: Record<string, unknown>) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/cancel`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function archiveContract(id: number, rowVersion: number, reason: string) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/archive`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function restoreContract(id: number, rowVersion: number, reason: string) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/restore`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

// ---- Payments (3C) ---------------------------------------------------------

export async function listInstallments(contractId: number) {
  return apiRequest<{ items: Array<InstallmentWithDerived & { contractId: number }> }>(
    `/api/v1/contracts/${contractId}/payment-installments`,
  );
}

export async function getContractPaymentFeed(contractId: number) {
  return apiRequest<{
    installments: Array<InstallmentWithDerived & { contractId: number }>;
    receipts: ReceiptPublic[];
  }>(`/api/v1/contracts/${contractId}/payment-feed`);
}

export async function getInstallment(installmentId: number) {
  return apiRequest<InstallmentWithDerived & { contractId: number }>(
    `/api/v1/payment-installments/${installmentId}`,
  );
}

export async function putInstallments(
  contractId: number,
  items: Array<{
    seqNo: number;
    name: string;
    dueDate: string;
    amountCents: number;
    conditionText?: string | null;
  }>,
  rowVersion: number,
) {
  return apiRequest<{ items: Array<InstallmentWithDerived> }>(
    `/api/v1/contracts/${contractId}/payment-installments`,
    { method: 'PUT', body: JSON.stringify({ items, rowVersion }) },
  );
}

export async function ensureDefaultInstallmentPlan(contractId: number) {
  return apiRequest<{ items: Array<InstallmentWithDerived> }>(
    `/api/v1/contracts/${contractId}/payment-installments/default`,
    { method: 'POST' },
  );
}

export async function listReceipts(installmentId: number) {
  return apiRequest<{ items: ReceiptPublic[]; effectiveReceivedCents: number }>(
    `/api/v1/payment-installments/${installmentId}/receipts`,
  );
}

export async function createReceipt(installmentId: number, input: Record<string, unknown>) {
  return apiRequest<ReceiptPublic>(`/api/v1/payment-installments/${installmentId}/receipts`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function voidReceipt(id: number, reason: string) {
  return apiRequest<ReceiptPublic>(`/api/v1/payment-receipts/${id}/void`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export async function reverseReceipt(id: number, input: Record<string, unknown>) {
  return apiRequest<ReceiptPublic>(`/api/v1/payment-receipts/${id}/reverse`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export type { InstallmentPublic };
