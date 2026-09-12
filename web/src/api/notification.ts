import type { ListResult, NotificationPublic, NotificationStats } from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export type { ListResult };

export async function listNotifications(params: Record<string, unknown>, signal?: AbortSignal) {
  return apiRequest<ListResult<NotificationPublic>>(`/api/v1/notifications${buildQuery(params)}`, {
    signal,
  });
}

export async function getNotificationStats(signal?: AbortSignal) {
  return apiRequest<NotificationStats>('/api/v1/notifications/stats', { signal });
}

export async function getUnreadNotificationCount() {
  return apiRequest<{ count: number }>('/api/v1/notifications/unread-count');
}

export async function markNotificationRead(id: number) {
  return apiRequest<NotificationPublic>(`/api/v1/notifications/${id}/read`, { method: 'POST' });
}

export async function markAllNotificationsRead() {
  return apiRequest<{ updated: number }>('/api/v1/notifications/read-all', { method: 'POST' });
}

export async function markNotificationUnread(id: number) {
  return apiRequest<NotificationPublic>(`/api/v1/notifications/${id}/unread`, { method: 'POST' });
}

export async function batchMarkNotificationsRead(ids: number[]) {
  return apiRequest<{ updated: number }>('/api/v1/notifications/batch-read', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
}

export async function batchMarkNotificationsUnread(ids: number[]) {
  return apiRequest<{ updated: number }>('/api/v1/notifications/batch-unread', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
}

export async function resolveNotification(id: number, reason?: string) {
  return apiRequest<NotificationPublic>(`/api/v1/notifications/${id}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}
