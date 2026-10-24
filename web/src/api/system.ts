import type {
  ArchiveCenterListResponse,
  ArchiveEntityType,
  ListColumnSettingDto,
  PutListColumnSettingRequest,
} from '@ruiding/shared';
import { apiRequest } from './client';

export async function listArchivedRecords(params: {
  type?: ArchiveEntityType;
  q?: string;
  page?: number;
  pageSize?: number;
}) {
  const search = new URLSearchParams();
  if (params.type) search.set('type', params.type);
  if (params.q) search.set('q', params.q);
  if (params.page && params.page > 1) search.set('page', String(params.page));
  if (params.pageSize) search.set('pageSize', String(params.pageSize));
  const query = search.toString();
  return apiRequest<ArchiveCenterListResponse>(`/api/v1/system/archive${query ? `?${query}` : ''}`);
}

export async function fetchSystemListColumnSetting(listId: string) {
  return apiRequest<ListColumnSettingDto | null>(`/api/v1/system/ui-settings/list-columns/${listId}`);
}

export async function saveSystemListColumnSetting(
  listId: string,
  payload: PutListColumnSettingRequest,
) {
  return apiRequest<ListColumnSettingDto>(`/api/v1/system/ui-settings/list-columns/${listId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}
