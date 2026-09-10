import type { ContactPublic, ContactStats } from '@ruiding/shared';
import { apiRequest } from './client';

export type AffiliationPublic = {
  id: number;
  organizationUnitId: number;
  organizationPath: string[];
  position: string | null;
  isPrimary: boolean;
  startDate: string | null;
  endDate: string | null;
};

export type ContactDetail = ContactPublic & { affiliations: AffiliationPublic[] };

export type ContactMergePreview = {
  sourceId: number;
  targetId: number;
  sourceRowVersion: number;
  targetRowVersion: number;
  affiliationCount: number;
  topicCount: number;
  previewHash: string;
  sourceName: string;
  targetName: string;
};

export type ContactListPage = {
  cursor: string | null;
  nextCursor: string | null;
  limit: number;
  mode?: 'paged';
  page?: number;
  pageSize?: number;
  total?: number;
};

export async function listContacts(
  params: Record<string, string | undefined>,
  signal?: AbortSignal,
) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const query = search.toString();
  return apiRequest<{ items: ContactPublic[]; page: ContactListPage }>(
    `/api/v1/contacts${query ? `?${query}` : ''}`,
    { signal },
  );
}

export async function getContactStats(signal?: AbortSignal) {
  return apiRequest<ContactStats>('/api/v1/contacts/stats', { signal });
}

export async function getContact(id: number, signal?: AbortSignal) {
  return apiRequest<ContactDetail>(`/api/v1/contacts/${id}`, { signal });
}

export async function createContact(input: Record<string, unknown>) {
  return apiRequest<ContactDetail>('/api/v1/contacts', { method: 'POST', body: JSON.stringify(input) });
}

export async function patchContact(id: number, input: Record<string, unknown>) {
  return apiRequest<ContactDetail>(`/api/v1/contacts/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function addAffiliation(contactId: number, input: Record<string, unknown>) {
  return apiRequest<ContactDetail>(`/api/v1/contacts/${contactId}/affiliations`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function patchAffiliation(
  contactId: number,
  affiliationId: number,
  input: Record<string, unknown>,
) {
  return apiRequest<ContactDetail>(`/api/v1/contacts/${contactId}/affiliations/${affiliationId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function endAffiliation(contactId: number, affiliationId: number, endDate: string) {
  return apiRequest<ContactDetail>(`/api/v1/contacts/${contactId}/affiliations/${affiliationId}/end`, {
    method: 'POST',
    body: JSON.stringify({ endDate }),
  });
}

export async function putContactTopics(id: number, topicIds: number[], rowVersion: number) {
  return apiRequest<ContactDetail>(`/api/v1/contacts/${id}/topics`, {
    method: 'PUT',
    body: JSON.stringify({ topicIds, rowVersion }),
  });
}

export async function archiveContact(id: number, rowVersion: number) {
  return apiRequest<ContactDetail>(`/api/v1/contacts/${id}/archive`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function restoreContact(id: number, rowVersion: number) {
  return apiRequest<ContactDetail>(`/api/v1/contacts/${id}/restore`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function previewContactMerge(sourceId: number, targetId: number) {
  return apiRequest<ContactMergePreview>(`/api/v1/contacts/${sourceId}/merge-preview?targetId=${targetId}`);
}

export async function mergeContact(sourceId: number, input: Record<string, unknown>) {
  return apiRequest<ContactDetail>(`/api/v1/contacts/${sourceId}/merge`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
