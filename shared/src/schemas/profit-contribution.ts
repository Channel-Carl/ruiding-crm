import { z } from 'zod';
import { profitMonthSchema } from './monthly-profit';

export const DEFAULT_CONTRIBUTION_THRESHOLDS = {
  brand: { highSalesCents: 100_000_000, highMarginRatePct: 20 },
  product: { highSalesCents: 10_000_000, highMarginRatePct: 20 },
} as const;
export const contributionThresholdsSchema = z.object({
  highSalesCents: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  highMarginRatePct: z.number().min(0).max(100),
});
export type ContributionThresholds = z.infer<typeof contributionThresholdsSchema>;
export const CONTRIBUTION_CATEGORY_LABELS = {
  high_sales_high_margin: '高销售额·高毛利率',
  high_sales_low_margin: '高销售额·低毛利率',
  low_sales_high_margin: '低销售额·高毛利率',
  low_sales_low_margin: '低销售额·低毛利率',
  no_sales: '未成交',
  pending_cost: '成本待核对',
  loss: '亏损',
} as const;
export type ContributionCategory = keyof typeof CONTRIBUTION_CATEGORY_LABELS;

export const profitContributionQuerySchema = z
  .object({
    dimension: z.enum(['brand', 'product']).default('brand'),
    granularity: z.enum(['month', 'quarter', 'year']).optional(),
    startMonth: profitMonthSchema,
    endMonth: profitMonthSchema,
    includeAfterSales: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    stockAgeDays: z.coerce.number().int().min(1).max(36500).default(180),
    repairCount: z.coerce.number().int().min(1).max(10000).default(3),
    highSalesCents: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
    highMarginRatePct: z.coerce.number().min(0).max(100).default(20),
    q: z.string().trim().max(100).default(''),
    groupKey: z.string().max(300).optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .superRefine((value, ctx) => {
    if (
      value.endMonth < value.startMonth ||
      Number(value.endMonth.slice(0, 4)) - Number(value.startMonth.slice(0, 4)) > 10
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['endMonth'],
        message: '请选择先后有效且跨度不超过十年的月份',
      });
    }
  })
  .transform((value) => ({
    ...value,
    highSalesCents:
      value.highSalesCents ?? DEFAULT_CONTRIBUTION_THRESHOLDS[value.dimension].highSalesCents,
  }));
export type ProfitContributionQuery = z.infer<typeof profitContributionQuerySchema>;

export interface ContributionLine {
  contractId: number;
  contractNo: string;
  itemId: number;
  productId: number | null;
  label: string;
  quantity: number;
  salesCents: number;
  /** 同合同同产品采购成本只在该产品第一行展示，避免重复计算。 */
  productCostCents: number | null;
  costOwner: boolean;
  problems: string[];
}

export interface ContributionTrendPoint {
  month: string;
  salesCents: number;
  procurementCostCents: number | null;
  marginCents: number | null;
  marginRatePct: number | null;
}

export interface ContributionRow {
  category: ContributionCategory;
  availableInventoryQuantity: number | null;
  availableInventoryValueCents: number | null;
  longestAvailableDays: number | null;
  clues: string[];
  lowMarginRisk?: { thresholdPct: number | null; belowThreshold: boolean | null };
  key: string;
  label: string;
  brand: string;
  productId: number | null;
  salesCents: number;
  quantity: number;
  contractCount: number;
  procurementCostCents: number | null;
  marginCents: number | null;
  marginRatePct: number | null;
  contributionCents: number | null;
  pendingContractCount: number;
  estimatedContractCount: number;
  inventoryQuantity: number | null;
  inventoryValueCents: number | null;
  knownInventoryValueCents: number | null;
  pendingInventoryQuantity: number | null;
  oldestInboundDate: string | null;
  repairCaseCount: number | null;
  repairAssetCount: number | null;
  repeatRepairAssetCount: number | null;
  afterSalesCostCents: number | null;
  monthly: ContributionTrendPoint[];
}

export interface ProfitContribution {
  thresholds: ContributionThresholds;
  visibility: { inventory: boolean; repairs: boolean };
  dimension: 'brand' | 'product';
  startMonth: string;
  endMonth: string;
  includeAfterSales: boolean;
  inventoryAsOf: string;
  summary: {
    salesCents: number;
    knownMarginCents: number;
    marginCents: number | null;
    contributionCents: number | null;
    contractCount: number;
    pendingContractCount: number;
    emptyContractCount: number;
    inventoryValueCents: number | null;
    knownInventoryValueCents: number | null;
    pendingInventoryQuantity: number | null;
    repairCaseCount: number | null;
    repairAssetCount: number | null;
    repeatRepairAssetCount: number | null;
    monthly: ContributionTrendPoint[];
    salesYoYPct?: number | null;
    repairYoYPct?: number | null;
  };
  /** 当前搜索总体，图表使用全体分组，不随明细分页变化。 */
  groups: ContributionRow[];
  items: ContributionRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ContributionDetails {
  items: ContributionLine[];
  total: number;
  page: number;
  pageSize: number;
}
