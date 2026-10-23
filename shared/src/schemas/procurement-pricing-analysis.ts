import { z } from 'zod';
import { businessDateSchema, nonNegativeCentsSchema } from './common';

export const procurementCostAnalysisQuerySchema = z
  .object({
    productId: z.coerce.number().int().positive().optional(),
    supplierId: z.coerce.number().int().positive().optional(),
    brand: z.string().max(100).optional(),
    category: z.string().max(100).optional(),
    q: z.string().max(100).optional(),
    startDate: businessDateSchema.optional(),
    endDate: businessDateSchema.optional(),
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .superRefine((value, ctx) => {
    if (value.startDate && value.endDate && value.startDate > value.endDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: '结束日期不能早于开始日期',
      });
    }
  });

export type ProcurementCostAnalysisQuery = z.infer<typeof procurementCostAnalysisQuerySchema>;

export const procurementCostSummarySchema = z.object({
  totalUnits: z.number().int().nonnegative(),
  totalBareAmountCents: nonNegativeCentsSchema,
  totalLandedAmountCents: nonNegativeCentsSchema,
  totalOtherCostCents: nonNegativeCentsSchema,
  weightedAvgBarePriceCents: nonNegativeCentsSchema,
  weightedAvgLandedPriceCents: nonNegativeCentsSchema,
  medianBarePriceCents: nonNegativeCentsSchema,
  medianLandedPriceCents: nonNegativeCentsSchema,
  minBarePriceCents: nonNegativeCentsSchema,
  maxBarePriceCents: nonNegativeCentsSchema,
  minLandedPriceCents: nonNegativeCentsSchema,
  maxLandedPriceCents: nonNegativeCentsSchema,
  latestBarePriceCents: nonNegativeCentsSchema,
  latestLandedPriceCents: nonNegativeCentsSchema,
  latestOrderDate: z.string().nullable(),
  orderCount: z.number().int().nonnegative(),
  minBarePriceOrderId: z.number().int().positive().nullable().optional(),
  maxBarePriceOrderId: z.number().int().positive().nullable().optional(),
  minLandedPriceOrderId: z.number().int().positive().nullable().optional(),
  maxLandedPriceOrderId: z.number().int().positive().nullable().optional(),
  latestOrderId: z.number().int().positive().nullable().optional(),
});

export type ProcurementCostSummary = z.infer<typeof procurementCostSummarySchema>;

export const procurementCostScatterPointSchema = z.object({
  orderId: z.number().int().positive(),
  orderNo: z.string(),
  orderDate: z.string(),
  period: z.string(), // YYYY-MM
  bareUnitPriceCents: nonNegativeCentsSchema,
  landedUnitPriceCents: nonNegativeCentsSchema,
  unitOtherCostCents: nonNegativeCentsSchema,
  quantity: z.number().int().positive(),
  supplierName: z.string(),
});

export type ProcurementCostScatterPoint = z.infer<typeof procurementCostScatterPointSchema>;

export const procurementCostTrendPointSchema = z.object({
  period: z.string(),
  avgBarePriceCents: nonNegativeCentsSchema,
  avgLandedPriceCents: nonNegativeCentsSchema,
  totalUnits: z.number().int().nonnegative(),
  orderCount: z.number().int().nonnegative(),
});

export type ProcurementCostTrendPoint = z.infer<typeof procurementCostTrendPointSchema>;

export const procurementCostFactorItemSchema = z.object({
  key: z.string(),
  label: z.string(),
  avgBarePriceCents: nonNegativeCentsSchema,
  avgLandedPriceCents: nonNegativeCentsSchema,
  count: z.number().int().nonnegative(),
});

export type ProcurementCostFactorItem = z.infer<typeof procurementCostFactorItemSchema>;

export const procurementCostFactorsOverviewSchema = z.object({
  bySupplier: z.array(procurementCostFactorItemSchema),
  byQuantityTier: z.array(procurementCostFactorItemSchema),
});

export type ProcurementCostFactorsOverview = z.infer<typeof procurementCostFactorsOverviewSchema>;

export const procurementCostItemSchema = z.object({
  id: z.number().int().positive(),
  orderId: z.number().int().positive(),
  orderNo: z.string(),
  orderDate: z.string().nullable(),
  productId: z.number().int().positive(),
  brand: z.string(),
  model: z.string(),
  productName: z.string(),
  supplierId: z.number().int().positive(),
  supplierName: z.string(),
  quantity: z.number().int().positive(),
  currency: z.string(),
  fxRate: z.number().int().positive(),
  originalUnitPriceCents: nonNegativeCentsSchema,
  bareUnitPriceCents: nonNegativeCentsSchema,
  landedUnitPriceCents: nonNegativeCentsSchema,
  unitOtherCostCents: nonNegativeCentsSchema,
  otherCostRatio: z.number(), // 百分比
  amountCents: nonNegativeCentsSchema,
  landedAmountCents: nonNegativeCentsSchema,
  status: z.string(),
});

export type ProcurementCostItem = z.infer<typeof procurementCostItemSchema>;

export const procurementCostAnalysisResultSchema = z.object({
  sampleInfo: z
    .object({
      minimumSampleSize: z.number().int().positive(),
      observedSampleSize: z.number().int().nonnegative(),
      sufficient: z.boolean(),
    })
    .optional(),
  summary: procurementCostSummarySchema,
  trend: z.array(procurementCostTrendPointSchema),
  scatterPoints: z.array(procurementCostScatterPointSchema),
  factors: procurementCostFactorsOverviewSchema,
  items: z.array(procurementCostItemSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});

export type ProcurementCostAnalysisResult = z.infer<typeof procurementCostAnalysisResultSchema>;
