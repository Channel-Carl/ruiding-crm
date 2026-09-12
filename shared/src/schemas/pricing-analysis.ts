import { z } from 'zod';
import { businessDateSchema, nonNegativeCentsSchema } from './common';
import type { OrganizationType } from '../enums/organization';

export const pricingCustomerRoleSchema = z.enum(['end_user', 'buyer']);
export type PricingCustomerRole = z.infer<typeof pricingCustomerRoleSchema>;

export const pricingAnalysisQuerySchema = z.object({
  productId: z.coerce.number().int().positive().optional(),
  brand: z.string().max(100).optional(),
  category: z.string().max(100).optional(),
  q: z.string().max(100).optional(),
  customerRole: pricingCustomerRoleSchema.default('end_user'),
  customerTypes: z
    .string()
    .optional()
    .transform((val) => (val ? (val.split(',').filter(Boolean) as OrganizationType[]) : undefined)),
  province: z.string().max(50).optional(),
  city: z.string().max(50).optional(),
  startDate: businessDateSchema.optional(),
  endDate: businessDateSchema.optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type PricingAnalysisQuery = z.infer<typeof pricingAnalysisQuerySchema>;

export const pricingAnalysisSummarySchema = z.object({
  totalUnits: z.number().int().nonnegative(),
  totalAmountCents: nonNegativeCentsSchema,
  weightedAvgPriceCents: nonNegativeCentsSchema,
  medianPriceCents: nonNegativeCentsSchema,
  maxPriceCents: nonNegativeCentsSchema,
  minPriceCents: nonNegativeCentsSchema,
  latestPriceCents: nonNegativeCentsSchema,
  latestSignDate: z.string().nullable(),
  suggestedMinPriceCents: nonNegativeCentsSchema,
  suggestedMaxPriceCents: nonNegativeCentsSchema,
  contractCount: z.number().int().nonnegative(),
});

export type PricingAnalysisSummary = z.infer<typeof pricingAnalysisSummarySchema>;

export const pricingScatterPointSchema = z.object({
  contractId: z.number().int().positive(),
  contractNo: z.string(),
  signDate: z.string(),
  period: z.string(), // YYYY-MM
  unitPriceCents: nonNegativeCentsSchema,
  quantity: z.number().int().positive(),
  customerName: z.string(),
});

export type PricingScatterPoint = z.infer<typeof pricingScatterPointSchema>;

export const pricingAnalysisTrendPointSchema = z.object({
  period: z.string(),
  medianPriceCents: nonNegativeCentsSchema,
  weightedAvgPriceCents: nonNegativeCentsSchema,
  totalUnits: z.number().int().nonnegative(),
  contractCount: z.number().int().nonnegative(),
});

export type PricingAnalysisTrendPoint = z.infer<typeof pricingAnalysisTrendPointSchema>;

export const pricingFactorBarItemSchema = z.object({
  key: z.string(),
  label: z.string(),
  avgPriceCents: nonNegativeCentsSchema,
  count: z.number().int().nonnegative(),
});

export type PricingFactorBarItem = z.infer<typeof pricingFactorBarItemSchema>;

export const pricingFactorsOverviewSchema = z.object({
  byCustomerType: z.array(pricingFactorBarItemSchema),
  byRegion: z.array(pricingFactorBarItemSchema),
  byQuantityTier: z.array(pricingFactorBarItemSchema),
});

export type PricingFactorsOverview = z.infer<typeof pricingFactorsOverviewSchema>;

export const pricingAnalysisItemSchema = z.object({
  id: z.number().int().positive(),
  contractId: z.number().int().positive(),
  contractNo: z.string(),
  contractTitle: z.string(),
  signDate: z.string().nullable(),
  productId: z.number().int().positive().nullable(),
  brand: z.string(),
  model: z.string(),
  description: z.string().nullable(),
  unitPriceCents: nonNegativeCentsSchema,
  quantity: z.number().int().positive(),
  amountCents: nonNegativeCentsSchema,
  relativeMedianPercent: z.number().nullable(), // e.g. +15.6 or -5.5
  customerName: z.string(),
  customerRole: pricingCustomerRoleSchema,
  customerType: z.string().nullable(),
  province: z.string().nullable(),
  city: z.string().nullable(),
  ownerAccountName: z.string(),
});

export type PricingAnalysisItem = z.infer<typeof pricingAnalysisItemSchema>;

export const pricingAnalysisResultSchema = z.object({
  summary: pricingAnalysisSummarySchema,
  trend: z.array(pricingAnalysisTrendPointSchema),
  scatterPoints: z.array(pricingScatterPointSchema),
  factors: pricingFactorsOverviewSchema,
  items: z.array(pricingAnalysisItemSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});

export type PricingAnalysisResult = z.infer<typeof pricingAnalysisResultSchema>;
