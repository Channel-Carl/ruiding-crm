import { z } from 'zod';
import { businessDateSchema } from './common';
import { beijingToday } from '../lib/beijing-time';

export const DEFAULT_RFM_THRESHOLDS = {
  recentDays: 180,
  frequentCount: 2,
  highAmountCents: 10_000_000,
  silentDays: 300,
  declinePercent: 50,
} as const;

export const rfmThresholdsSchema = z.object({
  silentDays: z.coerce.number().int().min(1).max(36500).default(300),
  declinePercent: z.coerce.number().min(0).max(100).default(50),
  recentDays: z.coerce.number().int().min(1).max(36500),
  frequentCount: z.coerce.number().int().min(1).max(1_000_000),
  highAmountCents: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
});
export type RfmThresholds = z.infer<typeof rfmThresholdsSchema>;

export const RFM_SEGMENTS = [
  { key: '111', label: '近期 · 高额 · 高频' },
  { key: '101', label: '近期 · 高额 · 低频' },
  { key: '110', label: '近期 · 低额 · 高频' },
  { key: '100', label: '近期 · 低额 · 低频' },
  { key: '011', label: '长期 · 高额 · 高频' },
  { key: '001', label: '长期 · 高额 · 低频' },
  { key: '010', label: '长期 · 低额 · 高频' },
  { key: '000', label: '长期 · 低额 · 低频' },
  { key: 'no_period_orders', label: '观察期无成交' },
] as const;
export type RfmSegment = (typeof RFM_SEGMENTS)[number]['key'];
export const RFM_SEGMENT_KEYS = RFM_SEGMENTS.map((s) => s.key);

export const rfmSortBySchema = z.enum([
  'lastSignDate',
  'recencyDays',
  'frequency',
  'monetaryCents',
  'segment',
]);
export type RfmSortBy = z.infer<typeof rfmSortBySchema>;

export const rfmSortOrderSchema = z.enum(['ascending', 'descending']);
export type RfmSortOrder = z.infer<typeof rfmSortOrderSchema>;

export const customerRfmQuerySchema = z
  .object({
    partyRole: z.enum(['end_user', 'buyer']).default('end_user'),
    startDate: businessDateSchema,
    endDate: businessDateSchema,
    recentDays: rfmThresholdsSchema.shape.recentDays.default(DEFAULT_RFM_THRESHOLDS.recentDays),
    frequentCount: rfmThresholdsSchema.shape.frequentCount.default(
      DEFAULT_RFM_THRESHOLDS.frequentCount,
    ),
    highAmountCents: rfmThresholdsSchema.shape.highAmountCents.default(
      DEFAULT_RFM_THRESHOLDS.highAmountCents,
    ),
    silentDays: rfmThresholdsSchema.shape.silentDays,
    declinePercent: rfmThresholdsSchema.shape.declinePercent,
    segment: z
      .string()
      .trim()
      .default('all')
      .refine(
        (val) => {
          if (val === 'all') return true;
          const parts = val
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          if (parts.length === 0) return false;
          return parts.every((p) => (RFM_SEGMENT_KEYS as readonly string[]).includes(p));
        },
        { message: '分群参数无效' },
      ),
    q: z.string().trim().max(100).default(''),
    sortBy: rfmSortBySchema.optional(),
    sortOrder: rfmSortOrderSchema.optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((value) => value.startDate <= value.endDate && value.endDate <= beijingToday(), {
    path: ['endDate'],
    message: '截止日期须不早于开始日期，且不能晚于今天',
  });
export type CustomerRfmQuery = z.infer<typeof customerRfmQuerySchema>;
export type CustomerRfmFilters = z.input<typeof customerRfmQuerySchema>;
export const customerRfmDetailsQuerySchema = customerRfmQuerySchema.safeExtend({
  customerId: z.coerce.number().int().positive(),
});

export interface RfmCustomer {
  customerId: number;
  name: string;
  organizationPath: string;
  lastSignDate: string;
  recencyDays: number;
  frequency: number;
  monetaryCents: number;
  segment: RfmSegment;
  lifetimeMonetaryCents: number;
  clues: string[];
  annualDeclinePercent: number | null;
}

export interface CustomerRfmReport {
  partyRole: 'end_user' | 'buyer';
  startDate: string;
  endDate: string;
  thresholds: RfmThresholds;
  concentration: { topCustomerCount: number; salesSharePercent: number | null };
  clueCoverage: {
    annualComparisonReady: boolean;
    annualStart: string;
    annualEnd: string;
  };
  summary: {
    customerCount: number;
    recentCustomerCount: number;
    contractCount: number;
    monetaryCents: number;
  };
  coverage: {
    firstSignDate: string | null;
    historicalContractCount: number;
    missingRoleContractCount: number;
    ambiguousRoleContractCount: number;
    excludedPeriodAmountCents: number;
  };
  segments: { key: RfmSegment; label: string; count: number }[];
  allPoints: RfmCustomer[];
  points: RfmCustomer[];
  items: RfmCustomer[];
  total: number;
  page: number;
  pageSize: number;
}

export interface RfmContract {
  id: number;
  contractNo: string;
  signDate: string;
  amountCents: number;
  status: string;
}
export interface CustomerRfmDetails {
  items: RfmContract[];
  total: number;
  page: number;
  pageSize: number;
}
