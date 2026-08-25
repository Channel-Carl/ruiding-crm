import type {
  ProcurementNeedDetail,
  ProcurementNeedPublic,
  ResearchProjectDetail,
  ResearchProjectPublic,
} from '@ruiding/shared';
import { apiRequest } from './client';

export interface ProjectListResult {
  items: ResearchProjectPublic[];
  page: number;
  pageSize: number;
  total: number;
}

export interface NeedListResult {
  items: ProcurementNeedPublic[];
  page: number;
  pageSize: number;
  total: number;
}

export async function listProjects(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  return apiRequest<ProjectListResult>(`/api/v1/research-projects?${search.toString()}`);
}

export async function getProject(id: number) {
  return apiRequest<ResearchProjectDetail>(`/api/v1/research-projects/${id}`);
}

export async function createProject(input: Record<string, unknown>) {
  return apiRequest<ResearchProjectDetail>('/api/v1/research-projects', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function patchProject(id: number, input: Record<string, unknown>) {
  return apiRequest<ResearchProjectDetail>(`/api/v1/research-projects/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function putProjectTopics(id: number, topicIds: number[], rowVersion: number) {
  return apiRequest<ResearchProjectDetail>(`/api/v1/research-projects/${id}/topics`, {
    method: 'PUT',
    body: JSON.stringify({ topicIds, rowVersion }),
  });
}

export async function archiveProject(id: number, rowVersion: number, reason: string) {
  return apiRequest<ResearchProjectDetail>(`/api/v1/research-projects/${id}/archive`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function restoreProject(id: number, rowVersion: number, reason: string) {
  return apiRequest<ResearchProjectDetail>(`/api/v1/research-projects/${id}/restore`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function listNeeds(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  return apiRequest<NeedListResult>(`/api/v1/procurement-needs?${search.toString()}`);
}

export async function getNeed(id: number) {
  return apiRequest<ProcurementNeedDetail>(`/api/v1/procurement-needs/${id}`);
}

export async function createNeed(input: Record<string, unknown>) {
  return apiRequest<ProcurementNeedDetail>('/api/v1/procurement-needs', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function patchNeed(id: number, input: Record<string, unknown>) {
  return apiRequest<ProcurementNeedDetail>(`/api/v1/procurement-needs/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function fulfillNeed(
  id: number,
  fulfillmentResult: string,
  fulfilledDate: string,
  rowVersion: number,
) {
  return apiRequest<ProcurementNeedDetail>(`/api/v1/procurement-needs/${id}/fulfill`, {
    method: 'POST',
    body: JSON.stringify({ fulfillmentResult, fulfilledDate, rowVersion }),
  });
}

export async function reopenNeed(id: number, rowVersion: number, reason: string) {
  return apiRequest<ProcurementNeedDetail>(`/api/v1/procurement-needs/${id}/reopen`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function cancelNeed(id: number, rowVersion: number, reason: string) {
  return apiRequest<ProcurementNeedDetail>(`/api/v1/procurement-needs/${id}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function archiveNeed(id: number, rowVersion: number, reason: string) {
  return apiRequest<ProcurementNeedDetail>(`/api/v1/procurement-needs/${id}/archive`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function restoreNeed(id: number, rowVersion: number, reason: string) {
  return apiRequest<ProcurementNeedDetail>(`/api/v1/procurement-needs/${id}/restore`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}
