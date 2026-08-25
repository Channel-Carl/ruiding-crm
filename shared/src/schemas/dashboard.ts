import { z } from 'zod';
import { businessDateSchema } from './common';

export const dashboardQuerySchema = z.object({
  asOf: businessDateSchema.optional(),
});

export const dashboardForecastQuerySchema = dashboardQuerySchema.extend({
  months: z.coerce.number().int().min(1).max(12).optional(),
});

export const dashboardDistributionQuerySchema = dashboardQuerySchema.extend({
  dimension: z.enum(['product', 'researchTopic']).optional(),
});

export const dashboardWidgetValueSchema = z.object({
  value: z.union([z.number(), z.null()]),
  count: z.number().int().nonnegative().optional(),
  drillDown: z.record(z.string(), z.string()).optional(),
});

export const dashboardSummarySchema = z.object({
  generatedAt: z.string(),
  asOf: z.string(),
  timezone: z.literal('Asia/Shanghai'),
  partial: z.boolean().optional(),
  widgets: z.record(z.string(), dashboardWidgetValueSchema),
});

export type DashboardSummary = z.infer<typeof dashboardSummarySchema>;
