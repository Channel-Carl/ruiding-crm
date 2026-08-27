import type { OpportunityDetail, OpportunityListItem, OpportunityStats } from '@ruiding/shared';
import { apiRequest } from './client';

export interface OppListResult {
  items: OpportunityListItem[];
  page: number;
  pageSize: number;
  total: number;
}

export interface PipelineCardDto {
  id: number;
  title: string;
  amountCents: number;
  expectedCloseDate: string | null;
  winProbability: number;
  parameterInfluence: string;
  stage: string;
  currentBlocker: string | null;
  nextActionSummary: string | null;
  nextActionDueDate: string | null;
  health: string;
  missingNextAction: boolean;
  staleDays: number;
}

export interface PipelineResult {
  stages: Array<{
    stage: string;
    count: number;
    amountCents: number;
    weightedAmountCents: number;
    cards: PipelineCardDto[];
  }>;
}

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export async function listOpps(params: Record<string, unknown>) {
  return apiRequest<OppListResult>(`/api/v1/opportunities${query(params)}`);
}

export async function oppStats() {
  return apiRequest<OpportunityStats>('/api/v1/opportunities/stats');
}

export async function pipeline(perStageLimit = 10) {
  return apiRequest<PipelineResult>(`/api/v1/opportunities/pipeline?perStageLimit=${perStageLimit}`);
}

export async function getOpp(id: number) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}`);
}

/** Resolve a legacy procurement-need id to its unified opportunity id (slice-06). */
export async function resolveLegacyNeed(id: number) {
  return apiRequest<{ opportunityId: number | null }>(
    `/api/v1/opportunities/resolve-legacy?type=procurement_need&id=${id}`,
  );
}

export async function createOpp(input: Record<string, unknown>) {
  return apiRequest<OpportunityDetail>('/api/v1/opportunities', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function patchOpp(id: number, input: Record<string, unknown>) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function changeStage(id: number, input: Record<string, unknown>) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}/change-stage`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function holdOpp(id: number, input: Record<string, unknown>) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}/hold`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function resumeOpp(id: number, rowVersion: number) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}/resume`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function winOpp(id: number, wonDate: string, rowVersion: number) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}/win`, {
    method: 'POST',
    body: JSON.stringify({ wonDate, rowVersion }),
  });
}

export async function loseOpp(id: number, input: Record<string, unknown>) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}/lose`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function reopenOpp(id: number, input: Record<string, unknown>) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}/reopen`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function archiveOpp(id: number, rowVersion: number, reason: string, restore = false) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}/${restore ? 'restore' : 'archive'}`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function putProducts(id: number, items: unknown[], rowVersion: number) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}/products`, {
    method: 'PUT',
    body: JSON.stringify({ items, rowVersion }),
  });
}

export async function putStakeholders(id: number, items: unknown[], rowVersion: number) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}/stakeholders`, {
    method: 'PUT',
    body: JSON.stringify({ items, rowVersion }),
  });
}

export async function addCompetitor(id: number, input: Record<string, unknown>) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}/competitors`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function deleteCompetitor(id: number, competitorId: number) {
  return apiRequest<OpportunityDetail>(`/api/v1/opportunities/${id}/competitors/${competitorId}`, {
    method: 'DELETE',
  });
}
