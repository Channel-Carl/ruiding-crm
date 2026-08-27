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
  previousValue: z.union([z.number(), z.null()]).optional(),
  previousCount: z.number().int().nonnegative().optional(),
  /** Basis points (1/10000); null when previous is zero or unavailable. */
  deltaPct: z.number().int().nullable().optional(),
  drillDown: z.record(z.string(), z.string()).optional(),
});

export const dashboardFunnelStageSchema = z.object({
  key: z.string(),
  label: z.string(),
  count: z.number().int().nonnegative(),
  amountCents: z.number().int().nonnegative(),
  drillDown: z.record(z.string(), z.string()).optional(),
});

export const dashboardProvinceRowSchema = z.object({
  province: z.string(),
  count: z.number().int().nonnegative(),
  amountCents: z.number().int().nonnegative(),
  drillDown: z.record(z.string(), z.string()).optional(),
});

export const dashboardOrgRankRowSchema = z.object({
  organizationId: z.number().int().positive(),
  name: z.string(),
  province: z.string().nullable(),
  count: z.number().int().nonnegative(),
  amountCents: z.number().int().nonnegative(),
  drillDown: z.record(z.string(), z.string()).optional(),
});

export const dashboardWarrantyPreviewSchema = z.object({
  id: z.number().int().positive(),
  brand: z.string(),
  model: z.string(),
  organizationName: z.string().nullable(),
  warrantyUntil: z.string(),
  drillDown: z.record(z.string(), z.string()).optional(),
});

export const dashboardPaymentPreviewSchema = z.object({
  contractId: z.number().int().positive(),
  contractNo: z.string(),
  organizationName: z.string().nullable(),
  outstandingCents: z.number().int().nonnegative(),
  dueDate: z.string(),
  status: z.enum(['overdue', 'due_soon']),
  drillDown: z.record(z.string(), z.string()).optional(),
});

export const dashboardSummarySchema = z.object({
  generatedAt: z.string(),
  asOf: z.string(),
  timezone: z.literal('Asia/Shanghai'),
  partial: z.boolean().optional(),
  widgets: z.record(z.string(), dashboardWidgetValueSchema),
  funnel: z.array(dashboardFunnelStageSchema).optional(),
  provinces: z.array(dashboardProvinceRowSchema).optional(),
  keyOrganizationRanking: z.array(dashboardOrgRankRowSchema).optional(),
  warrantyPreview: z.array(dashboardWarrantyPreviewSchema).optional(),
  paymentPreview: z.array(dashboardPaymentPreviewSchema).optional(),
});

export type DashboardWidgetValue = z.infer<typeof dashboardWidgetValueSchema>;
export type DashboardFunnelStage = z.infer<typeof dashboardFunnelStageSchema>;
export type DashboardProvinceRow = z.infer<typeof dashboardProvinceRowSchema>;
export type DashboardOrgRankRow = z.infer<typeof dashboardOrgRankRowSchema>;
export type DashboardWarrantyPreview = z.infer<typeof dashboardWarrantyPreviewSchema>;
export type DashboardPaymentPreview = z.infer<typeof dashboardPaymentPreviewSchema>;
export type DashboardSummary = z.infer<typeof dashboardSummarySchema>;
