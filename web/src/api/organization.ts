import type { OrganizationOverview, OrganizationUnitPublic } from '@ruiding/shared';
import { apiRequest } from './client';

export async function getOrgOverview(id: number) {
  return apiRequest<OrganizationOverview>(`/api/v1/organization-units/${id}/overview`);
}

export async function listOrgRoots(includeArchived = false) {
  const q = includeArchived ? '?includeArchived=true' : '';
  return apiRequest<OrganizationUnitPublic[]>(`/api/v1/organization-units/roots${q}`);
}

export async function listOrgChildren(id: number, includeArchived = false) {
  const q = includeArchived ? '?includeArchived=true' : '';
  return apiRequest<OrganizationUnitPublic[]>(`/api/v1/organization-units/${id}/children${q}`);
}

export async function searchOrgs(params: Record<string, string | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const query = search.toString();
  return apiRequest<{ items: OrganizationUnitPublic[]; page: { nextCursor: string | null; limit: number } }>(
    `/api/v1/organization-units/search${query ? `?${query}` : ''}`,
  );
}

export async function getOrg(id: number) {
  return apiRequest<
    OrganizationUnitPublic & {
      aliases: Array<{ id: number; alias: string }>;
      topicIds: number[];
      children: OrganizationUnitPublic[];
    }
  >(`/api/v1/organization-units/${id}`);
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

