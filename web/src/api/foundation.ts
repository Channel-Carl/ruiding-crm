import type { AuditLogPublic, FoundationDashboard, FoundationQualityIssue } from '@ruiding/shared';
import { apiRequest } from './client';

export async function getFoundationDashboard() {
  return apiRequest<FoundationDashboard>('/api/v1/dashboard/foundation');
}

export async function getFoundationQuality() {
  return apiRequest<{ issues: FoundationQualityIssue[] }>('/api/v1/data-quality/foundation');
}

export async function listAuditLogs(params: Record<string, string | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const query = search.toString();
  return apiRequest<{ items: AuditLogPublic[]; page: { nextCursor: string | null } }>(
    `/api/v1/system/audit-logs${query ? `?${query}` : ''}`,
  );
}
