import type { NotificationPublic } from '@ruiding/shared';
import { apiRequest } from './client';

export interface ListResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export async function listNotifications(params: Record<string, unknown>) {
  return apiRequest<ListResult<NotificationPublic>>(`/api/v1/notifications${query(params)}`);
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
