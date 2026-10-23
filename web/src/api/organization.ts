import type { OrganizationOverview, OrganizationUnitPublic } from '@ruiding/shared';
import { apiRequest } from './client';

const childrenCache = new Map<string, Promise<OrganizationUnitPublic[]>>();

function childrenKey(id: number, includeArchived: boolean): string {
  return `${includeArchived ? '1' : '0'}:${id}`;
}

export function rememberOrgChildren(
  id: number,
  children: OrganizationUnitPublic[],
  includeArchived = false,
): void {
  childrenCache.set(childrenKey(id, includeArchived), Promise.resolve(children));
}

export function invalidateOrgChildren(id?: number): void {
  if (id == null) {
    childrenCache.clear();
    return;
  }
  childrenCache.delete(childrenKey(id, false));
  childrenCache.delete(childrenKey(id, true));
}

export function prefetchOrgChildren(ids: number[]): void {
  const unique = [...new Set(ids.filter((id) => id > 0))];
  for (const id of unique) {
    void listOrgChildren(id);
  }
}

export async function getOrgOverview(id: number, signal?: AbortSignal) {
  return apiRequest<OrganizationOverview>(`/api/v1/organization-units/${id}/overview`, { signal });
}

export async function listOrgRoots(includeArchived = false) {
  const q = includeArchived ? '?includeArchived=true' : '';
  return apiRequest<OrganizationUnitPublic[]>(`/api/v1/organization-units/roots${q}`);
}

export async function listOrgChildren(id: number, includeArchived = false) {
  const key = childrenKey(id, includeArchived);
  const cached = childrenCache.get(key);
  if (cached) return cached;
  const q = includeArchived ? '?includeArchived=true' : '';
  const pending = apiRequest<OrganizationUnitPublic[]>(
    `/api/v1/organization-units/${id}/children${q}`,
  ).catch((error) => {
    childrenCache.delete(key);
    throw error;
  });
  childrenCache.set(key, pending);
  return pending;
}

export async function searchOrgs(params: Record<string, string | undefined>, signal?: AbortSignal) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const query = search.toString();
  return apiRequest<{
    items: OrganizationUnitPublic[];
    page: { nextCursor: string | null; limit: number };
  }>(`/api/v1/organization-units/search${query ? `?${query}` : ''}`, { signal });
}

export async function getOrg(id: number, signal?: AbortSignal) {
  return apiRequest<
    OrganizationUnitPublic & {
      aliases: Array<{ id: number; alias: string }>;
      topicIds: number[];
      children: OrganizationUnitPublic[];
      ancestors: OrganizationUnitPublic[];
    }
  >(`/api/v1/organization-units/${id}`, { signal });
}

export async function createOrg(input: Record<string, unknown>) {
  return apiRequest<OrganizationUnitPublic>('/api/v1/organization-units', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function patchOrg(id: number, input: Record<string, unknown>) {
  return apiRequest<OrganizationUnitPublic>(`/api/v1/organization-units/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function moveOrg(id: number, parentId: number | null, rowVersion: number) {
  return apiRequest(`/api/v1/organization-units/${id}/move`, {
    method: 'POST',
    body: JSON.stringify({ parentId, rowVersion }),
  });
}

export async function archiveOrg(id: number, rowVersion: number, confirmAffiliations?: boolean) {
  return apiRequest(`/api/v1/organization-units/${id}/archive`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, confirmAffiliations }),
  });
}

export async function restoreOrg(id: number, rowVersion: number) {
  return apiRequest(`/api/v1/organization-units/${id}/restore`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function addOrgAlias(id: number, alias: string) {
  return apiRequest(`/api/v1/organization-units/${id}/aliases`, {
    method: 'POST',
    body: JSON.stringify({ alias }),
  });
}

export async function previewOrgMerge(sourceId: number, targetId: number) {
  return apiRequest<{
    previewHash: string;
    sourceRowVersion: number;
    targetRowVersion: number;
    aliasCount: number;
    affiliationCount: number;
    topicCount: number;
    childCount: number;
    sourceName: string;
    targetName: string;
  }>(`/api/v1/organization-units/${sourceId}/merge-preview?targetId=${targetId}`);
}

export async function mergeOrg(sourceId: number, input: Record<string, unknown>) {
  return apiRequest(`/api/v1/organization-units/${sourceId}/merge`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function putOrgTopics(id: number, topicIds: number[], rowVersion: number) {
  return apiRequest(`/api/v1/organization-units/${id}/topics`, {
    method: 'PUT',
    body: JSON.stringify({ topicIds, rowVersion }),
  });
}
