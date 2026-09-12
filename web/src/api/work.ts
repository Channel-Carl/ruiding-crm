import type {
  ActivityListItem,
  ActivityPublic,
  TaskListItem,
  TaskPublic,
  TaskStats,
  TimelineEvent,
} from '@ruiding/shared';
import { apiRequest } from './client';

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export interface ListResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export async function listActivities(params: Record<string, unknown>, signal?: AbortSignal) {
  return apiRequest<ListResult<ActivityListItem>>(`/api/v1/activities${query(params)}`, { signal });
}

export async function listTasks(params: Record<string, unknown>, signal?: AbortSignal) {
  return apiRequest<{ items: TaskListItem[]; page: number; pageSize: number; total: number }>(
    `/api/v1/tasks${query(params)}`,
    { signal },
  );
}

export async function getTaskStats(signal?: AbortSignal) {
  return apiRequest<TaskStats>('/api/v1/tasks/stats', { signal });
}

export async function getTask(id: number) {
  return apiRequest<TaskPublic>(`/api/v1/tasks/${id}`);
}

export async function createActivity(input: Record<string, unknown>) {
  return apiRequest<ActivityPublic>('/api/v1/activities', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function createTask(input: Record<string, unknown>) {
  return apiRequest<TaskPublic>('/api/v1/tasks', { method: 'POST', body: JSON.stringify(input) });
}

export async function completeTask(id: number, rowVersion: number) {
  return apiRequest<TaskPublic>(`/api/v1/tasks/${id}/complete`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function cancelTask(id: number, rowVersion: number, reason: string) {
  return apiRequest<TaskPublic>(`/api/v1/tasks/${id}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function reopenTask(id: number, rowVersion: number) {
  return apiRequest<TaskPublic>(`/api/v1/tasks/${id}/reopen`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function archiveTask(id: number, rowVersion: number, reason: string) {
  return apiRequest<TaskPublic>(`/api/v1/tasks/${id}/archive`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function restoreTask(id: number, rowVersion: number, reason: string) {
  return apiRequest<TaskPublic>(`/api/v1/tasks/${id}/restore`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function archiveActivity(id: number, rowVersion: number, reason: string) {
  return apiRequest<ActivityPublic>(`/api/v1/activities/${id}/archive`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function restoreActivity(id: number, rowVersion: number, reason: string) {
  return apiRequest<ActivityPublic>(`/api/v1/activities/${id}/restore`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export interface TimelineResult {
  items: TimelineEvent[];
  nextCursor: string | null;
}

export async function getTimeline(params: Record<string, unknown>) {
  return apiRequest<TimelineResult>(`/api/v1/timeline${query(params)}`);
}
