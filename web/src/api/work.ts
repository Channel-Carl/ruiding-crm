import type { ActivityPublic, TaskListItem, TaskPublic, TaskStats } from '@ruiding/shared';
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

export async function listActivities(params: Record<string, unknown>) {
  return apiRequest<ListResult<ActivityPublic>>(`/api/v1/activities${query(params)}`);
}

export async function listTasks(params: Record<string, unknown>) {
  return apiRequest<{ items: TaskListItem[]; page: number; pageSize: number; total: number }>(
    `/api/v1/tasks${query(params)}`,
  );
}

export async function getTaskStats() {
  return apiRequest<TaskStats>('/api/v1/tasks/stats');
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

export interface TimelineResult {
  items: Array<{
    eventId: string;
    occurredAt: string;
    eventType: string;
    category: string;
    title: string;
    summary: string | null;
    actorAccountId: number | null;
    link: string;
  }>;
  nextCursor: string | null;
}

export async function getTimeline(params: Record<string, unknown>) {
  return apiRequest<TimelineResult>(`/api/v1/timeline${query(params)}`);
}
