import { ElMessage } from 'element-plus';
import { formatApiError } from '../lib/api-error';
import type {
  ListResult,
  ServiceActionPublic,
  ServiceCasePublic,
  ServiceCaseStats,
} from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export type { ListResult };

export interface ServiceCaseAssetOption {
  assetId: number;
  brand: string;
  model: string;
  serialNo: string | null;
  contractId: number | null;
  contractNo: string | null;
  customerOrganizationUnitId: number;
  customerName: string;
  buyerName: string | null;
  endUserName: string | null;
}

export async function listServiceCases(params: Record<string, unknown>, signal?: AbortSignal) {
  return apiRequest<ListResult<ServiceCasePublic>>(`/api/v1/service-cases${buildQuery(params)}`, {
    signal,
  });
}

export async function getServiceCaseStats(signal?: AbortSignal) {
  return apiRequest<ServiceCaseStats>('/api/v1/service-cases/stats', { signal });
}

export async function listServiceCaseAssetOptions(params: Record<string, unknown>) {
  return apiRequest<ListResult<ServiceCaseAssetOption>>(
    `/api/v1/service-cases/asset-options${buildQuery(params)}`,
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
  return apiRequest<{ items: ServiceActionPublic[] }>(
    `/api/v1/service-cases/${serviceCaseId}/actions`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function voidServiceAction(actionId: number, rowVersion: number, reason: string) {
  return apiRequest<{ items: ServiceActionPublic[] }>(`/api/v1/service-actions/${actionId}/void`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function listServiceContacts(params: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const key of ['q', 'organizationUnitId']) {
    if (params[key]) query.set(key, params[key]!);
  }
  return apiRequest<{ items: import('@ruiding/shared').ServiceContactOption[] }>(
    `/api/v1/service-cases/contact-options?${query}`,
  );
}

export async function fetchServiceOrganizationSuggestions(
  query: string,
  callback: (items: import('../lib/org-search').OrgSearchOption[]) => void,
) {
  try {
    const data = await apiRequest<{ items: import('@ruiding/shared').ServiceOrganizationOption[] }>(
      `/api/v1/service-cases/organization-options?q=${encodeURIComponent(query.trim())}`,
    );
    callback(
      data.items.map((item) => ({ id: item.id, value: item.path.join(' / ') || item.name })),
    );
  } catch (error) {
    callback([]);
    ElMessage.error(formatApiError(error, '无法加载机构，请重试'));
  }
}

export function createServiceContact(input: Record<string, unknown>) {
  return apiRequest<import('./contact').ContactDetail>('/api/v1/service-cases/contacts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function createServiceOrganization(input: Record<string, unknown>) {
  return apiRequest<import('@ruiding/shared').OrganizationUnitPublic>(
    '/api/v1/service-cases/organizations',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}
