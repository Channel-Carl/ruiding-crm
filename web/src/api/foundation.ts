import type {
  AuditLogDetail,
  AuditRelatedLogs,
  AuditLogPublic,
  FoundationDashboard,
  AuditUndoPreview,
  ContractUndoRequest,
  AuditUndoResult,
} from '@ruiding/shared';
import { apiRequest } from './client';

export async function getFoundationDashboard() {
  return apiRequest<FoundationDashboard>('/api/v1/dashboard/foundation');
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

export function getAuditLogDetail(id: number) {
  return apiRequest<AuditLogDetail>(`/api/v1/system/audit-logs/${id}`);
}
export function previewAuditUndo(id: number) {
  return apiRequest<AuditUndoPreview>(`/api/v1/system/audit-logs/${id}/undo-preview`);
}
export function executeAuditUndo(id: number, input: ContractUndoRequest) {
  return apiRequest<AuditUndoResult>(`/api/v1/system/audit-logs/${id}/undo`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
export function getRelatedAuditLogs(id: number, kind: 'operation' | 'entity', beforeId?: number) {
  const query = new URLSearchParams({ kind });
  if (beforeId) query.set('beforeId', String(beforeId));
  return apiRequest<AuditRelatedLogs>(`/api/v1/system/audit-logs/${id}/related?${query}`);
}
