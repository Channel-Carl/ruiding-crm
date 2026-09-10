import type { AssetPublic } from '@ruiding/shared';
import { apiRequest } from './client';

export interface ListResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalUnits?: number;
}

export type AssetAggregations = {
  totalUnits: number;
  recordCount: number;
  contractCount: number;
  deviceTypeCount: number;
  byContract: Array<{
    contractId: number | null;
    contractNo: string | null;
    unitCount: number;
    label: string;
  }>;
  byDevice: Array<{
    brand: string;
    model: string;
    brandNormalized: string;
    modelNormalized: string;
    unitCount: number;
    label: string;
  }>;
};

export interface AssetHistoryItem {
  id: number;
  eventType: string;
  eventDate: string;
  fromOrganizationUnitId: number | null;
  toOrganizationUnitId: number | null;
  fromStatus: string | null;
  toStatus: string | null;
  description: string;
  createdByAccountId: number;
  createdAt: string;
}

export interface AssetDetail extends AssetPublic {
  history: AssetHistoryItem[];
}

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export async function listAssets(params: Record<string, unknown>, signal?: AbortSignal) {
  return apiRequest<ListResult<AssetPublic>>(`/api/v1/assets${query(params)}`, { signal });
}

export async function getAssetAggregations(params: Record<string, unknown>, signal?: AbortSignal) {
  return apiRequest<AssetAggregations>(`/api/v1/assets/aggregations${query(params)}`, { signal });
}

export async function getAsset(id: number) {
  return apiRequest<AssetDetail>(`/api/v1/assets/${id}`);
}

export async function createAsset(input: Record<string, unknown>) {
  return apiRequest<AssetDetail>('/api/v1/assets', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function patchAsset(id: number, input: Record<string, unknown>) {
  return apiRequest<AssetDetail>(`/api/v1/assets/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function archiveAsset(id: number, rowVersion: number, reason: string) {
  return apiRequest<AssetDetail>(`/api/v1/assets/${id}/archive`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function restoreAsset(id: number, rowVersion: number, reason: string) {
  return apiRequest<AssetDetail>(`/api/v1/assets/${id}/restore`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function recordAssetDelivery(
  id: number,
  input: { date: string; note?: string; rowVersion: number },
) {
  return apiRequest<AssetDetail>(`/api/v1/assets/${id}/record-delivery`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function recordAssetInstallation(
  id: number,
  input: { date: string; note?: string; rowVersion: number },
) {
  return apiRequest<AssetDetail>(`/api/v1/assets/${id}/record-installation`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function recordAssetAcceptance(
  id: number,
  input: { date: string; note?: string; rowVersion: number },
) {
  return apiRequest<AssetDetail>(`/api/v1/assets/${id}/record-acceptance`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function transferAsset(
  id: number,
  input: {
    toOrganizationUnitId: number;
    custodianContactId?: number | null;
    date: string;
    note?: string;
    rowVersion: number;
  },
) {
  return apiRequest<AssetDetail>(`/api/v1/assets/${id}/transfer`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function changeAssetStatus(
  id: number,
  input: { lifecycleStatus: string; reason: string; rowVersion: number },
) {
  return apiRequest<AssetDetail>(`/api/v1/assets/${id}/change-status`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function getAssetHistory(id: number) {
  return apiRequest<{ items: AssetHistoryItem[] }>(`/api/v1/assets/${id}/history`);
}

export async function generateAssetsFromContractItem(
  contractItemId: number,
  input: {
    quantity: number;
    mode: 'per_unit' | 'batch';
    confirmEndUserOrganizationId: number;
  },
) {
  return apiRequest<{ createdIds: number[]; items: AssetPublic[] }>(
    `/api/v1/contract-items/${contractItemId}/generate-assets`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}
