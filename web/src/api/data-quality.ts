import type {
  DataQualityContext,
  DataQualityIssuesList,
  DataQualitySummary,
} from '@ruiding/shared';
import { apiRequest } from './client';

export async function getDataQualitySummary() {
  return apiRequest<DataQualitySummary>('/api/v1/data-quality/summary');
}

export async function listDataQualityIssues(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const query = search.toString();
  return apiRequest<DataQualityIssuesList>(
    `/api/v1/data-quality/issues${query ? `?${query}` : ''}`,
  );
}

export async function getDataQualityContext(issueKey: string) {
  return apiRequest<DataQualityContext>(
    `/api/v1/data-quality/issues/${encodeURIComponent(issueKey)}/context`,
  );
}
