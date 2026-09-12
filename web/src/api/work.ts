import type {
  ActivityListItem,
  ActivityPublic,
  ListResult,
  TaskListItem,
  TaskPublic,
  TaskStats,
  TimelineEvent,
} from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export type { ListResult };

export async function listActivities(params: Record<string, unknown>, signal?: AbortSignal) {
  return apiRequest<ListResult<ActivityListItem>>(`/api/v1/activities${buildQuery(params)}`, { signal });
}

export async function listTasks(params: Record<string, unknown>, signal?: AbortSignal) {
  return apiRequest<ListResult<TaskListItem>>(`/api/v1/tasks${buildQuery(params)}`, { signal });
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
  return apiRequest<TimelineResult>(`/api/v1/timeline${buildQuery(params)}`);
}
