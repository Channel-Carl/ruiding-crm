import { z } from 'zod';
import { NOTIFICATION_ENTITY_TYPES, NOTIFICATION_TYPES } from '../enums/asset-service';

export const notificationTypeSchema = z.enum(NOTIFICATION_TYPES);

export const notificationPublicSchema = z.object({
  id: z.number().int().positive(),
  type: notificationTypeSchema,
  title: z.string(),
  message: z.string(),
  entityType: z.enum(NOTIFICATION_ENTITY_TYPES),
  entityId: z.number().int().positive().nullable(),
  remindAt: z.string(),
  readAt: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  createdAt: z.string(),
  organizationId: z.number().int().positive().nullable().optional(),
  organizationName: z.string().nullable().optional(),
  contactId: z.number().int().positive().nullable().optional(),
  contactName: z.string().nullable().optional(),
});
export type NotificationPublic = z.infer<typeof notificationPublicSchema>;

export const notificationListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  status: z.enum(['all', 'unread', 'read', 'resolved']).optional(),
  unreadOnly: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  resolvedOnly: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  type: notificationTypeSchema.optional(),
  q: z.string().max(100).optional(),
  category: z.string().max(50).optional(),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

export const notificationStatsSchema = z.object({
  totalCount: z.number().int().nonnegative(),
  unreadCount: z.number().int().nonnegative(),
  readCount: z.number().int().nonnegative(),
  pendingTaskCount: z.number().int().nonnegative(),
  resolvedCount: z.number().int().nonnegative(),
});
export type NotificationStats = z.infer<typeof notificationStatsSchema>;

export const notificationBatchReadRequestSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(100),
});
export type NotificationBatchReadRequest = z.infer<typeof notificationBatchReadRequestSchema>;

export const jobRunPublicSchema = z.object({
  id: z.number().int().positive(),
  jobName: z.string(),
  scheduledFor: z.string(),
  status: z.enum(['running', 'success', 'partial', 'failed']),
  processedCount: z.number().int().nonnegative(),
  createdCount: z.number().int().nonnegative(),
  resolvedCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  errorSummary: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type JobRunPublic = z.infer<typeof jobRunPublicSchema>;

export const resolveNotificationRequestSchema = z.object({
  reason: z.string().max(500).optional(),
});
