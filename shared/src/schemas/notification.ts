import { z } from 'zod';
import { NOTIFICATION_TYPES } from '../enums/asset-service';

export const notificationTypeSchema = z.enum(NOTIFICATION_TYPES);

export const notificationPublicSchema = z.object({
  id: z.number().int().positive(),
  type: notificationTypeSchema,
  title: z.string(),
  message: z.string(),
  entityType: z.enum(['asset', 'payment_installment', 'task', 'opportunity', 'service_case', 'system']),
  entityId: z.number().int().positive().nullable(),
  remindAt: z.string(),
  readAt: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type NotificationPublic = z.infer<typeof notificationPublicSchema>;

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
