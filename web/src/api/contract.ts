import type {
  ContractListItem,
  ContractPublic,
  ContractStats,
  InstallmentPublic,
  InstallmentWithDerived,
  ReceiptPublic,
} from '@ruiding/shared';
import { apiRequest } from './client';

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
    hasOverdueInstallment: boolean;
  };
  warnings: string[];
  shipments?: Array<{
    id: number;
    contractId: number;
    trackingNo: string | null;
    shippedAt: string | null;
    recipientAddress: string | null;
    recipientContact: string | null;
    remark: string | null;
    rowVersion: number;
    createdAt: string;
    updatedAt: string;
  }>;
}

export interface ContractListResult {
  items: ContractListItem[];
  page: number;
  pageSize: number;
  total: number;
}

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export async function listContracts(params: Record<string, unknown>) {
  return apiRequest<ContractListResult>(`/api/v1/contracts${query(params)}`);
}

export async function getContractStats() {
  return apiRequest<ContractStats>('/api/v1/contracts/stats');
}

export async function listContractReceivables(params: Record<string, unknown>) {
  return apiRequest<{
    items: import('@ruiding/shared').ContractReceivablePublic[];
    page: number;
    pageSize: number;
    total: number;
  }>(`/api/v1/contracts/receivables${query(params)}`);
}

export async function getContract(id: number) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}`);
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

export async function putItems(id: number, items: unknown[], rowVersion: number) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/items`, {
    method: 'PUT',
    body: JSON.stringify({ items, rowVersion }),
  });
}

export async function putShipments(id: number, items: unknown[], rowVersion: number) {
  return apiRequest<ContractDetail>(`/api/v1/contracts/${id}/shipments`, {
    method: 'PUT',
    body: JSON.stringify({ items, rowVersion }),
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

// ---- Payments (3C) ---------------------------------------------------------

export async function listInstallments(contractId: number) {
  return apiRequest<{ items: Array<InstallmentWithDerived & { contractId: number }> }>(
    `/api/v1/contracts/${contractId}/payment-installments`,
  );
}

export async function putInstallments(
  contractId: number,
  items: Array<{ seqNo: number; name: string; dueDate: string; amountCents: number; conditionText?: string | null }>,
  rowVersion: number,
) {
  return apiRequest<{ items: Array<InstallmentWithDerived> }>(
    `/api/v1/contracts/${contractId}/payment-installments`,
    { method: 'PUT', body: JSON.stringify({ items, rowVersion }) },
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
