import type { ServiceActionPublic, ServiceCasePublic, ServiceCaseStats } from '@ruiding/shared';
import { apiRequest } from './client';

export interface ListResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface ServiceCaseAssetOption {
  assetId: number;
  brand: string;
  model: string;
  serialNo: string | null;
  contractId: number | null;
  contractNo: string | null;
  buyerName: string | null;
  endUserName: string | null;
}

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export async function listServiceCases(params: Record<string, unknown>, signal?: AbortSignal) {
  return apiRequest<ListResult<ServiceCasePublic>>(`/api/v1/service-cases${query(params)}`, {
    signal,
  });
}

export async function getServiceCaseStats(signal?: AbortSignal) {
  return apiRequest<ServiceCaseStats>('/api/v1/service-cases/stats', { signal });
}

export async function listServiceCaseAssetOptions(params: Record<string, unknown>) {
  return apiRequest<ListResult<ServiceCaseAssetOption>>(
    `/api/v1/service-cases/asset-options${query(params)}`,
  );
}

export async function getServiceCase(id: number) {
  return apiRequest<ServiceCasePublic>(`/api/v1/service-cases/${id}`);
}

export async function createServiceCase(input: Record<string, unknown>) {
  return apiRequest<ServiceCasePublic>('/api/v1/service-cases', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function patchServiceCase(id: number, input: Record<string, unknown>) {
  return apiRequest<ServiceCasePublic>(`/api/v1/service-cases/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function putServiceCaseAssets(id: number, assetIds: number[], rowVersion: number) {
  return apiRequest<ServiceCasePublic>(`/api/v1/service-cases/${id}/assets`, {
    method: 'PUT',
    body: JSON.stringify({ assetIds, rowVersion }),
  });
}

export async function changeServiceCaseStatus(
  id: number,
  input: { toStatus: string; reason?: string; rowVersion: number },
) {
  return apiRequest<ServiceCasePublic>(`/api/v1/service-cases/${id}/change-status`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function resolveServiceCase(
  id: number,
  input: { resolution: string; resolvedAt?: string; rowVersion: number },
) {
  return apiRequest<ServiceCasePublic>(`/api/v1/service-cases/${id}/resolve`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function closeServiceCase(id: number, rowVersion: number) {
  return apiRequest<ServiceCasePublic>(`/api/v1/service-cases/${id}/close`, {
    method: 'POST',
    body: JSON.stringify({ confirmedComplete: true, rowVersion }),
  });
}

export async function cancelServiceCase(id: number, reason: string, rowVersion: number) {
  return apiRequest<ServiceCasePublic>(`/api/v1/service-cases/${id}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason, rowVersion }),
  });
}

export async function archiveServiceCase(id: number, rowVersion: number, reason: string) {
  return apiRequest<ServiceCasePublic>(`/api/v1/service-cases/${id}/archive`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function restoreServiceCase(id: number, rowVersion: number, reason: string) {
  return apiRequest<ServiceCasePublic>(`/api/v1/service-cases/${id}/restore`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function listServiceActions(serviceCaseId: number) {
  return apiRequest<{ items: ServiceActionPublic[] }>(
    `/api/v1/service-cases/${serviceCaseId}/actions`,
  );
}

export async function createServiceAction(serviceCaseId: number, input: Record<string, unknown>) {
  return apiRequest<{ items: ServiceActionPublic[] }>(`/api/v1/service-cases/${serviceCaseId}/actions`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function voidServiceAction(actionId: number, rowVersion: number, reason: string) {
  return apiRequest<{ items: ServiceActionPublic[] }>(`/api/v1/service-actions/${actionId}/void`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}
