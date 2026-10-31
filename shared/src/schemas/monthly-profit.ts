import { z } from 'zod';
import { nonNegativeCentsSchema } from './common';
import type { ContractMargin } from './contract-margin';

export const profitMonthSchema = z
  .string()
  .regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/, '请选择有效月份');
export const monthlyProfitQuerySchema = z.object({
  month: profitMonthSchema,
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(200).optional(),
});
export const monthlyExpenseInputSchema = z
  .object({
    outboundFreightCents: nonNegativeCentsSchema.nullable(),
    laborCents: nonNegativeCentsSchema.nullable(),
    rentCents: nonNegativeCentsSchema.nullable(),
    otherCents: nonNegativeCentsSchema.nullable(),
    remark: z.string().trim().max(2000).nullable(),
    status: z.enum(['draft', 'confirmed']),
    rowVersion: z.number().int().min(0).refine(Number.isSafeInteger),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.status !== 'confirmed') return;
    for (const key of ['outboundFreightCents', 'laborCents', 'rentCents', 'otherCents'] as const) {
      if (value[key] === null)
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: '确认前请补齐费用，无此项费用请填 0',
        });
    }
  });
export type MonthlyExpenseInput = z.infer<typeof monthlyExpenseInputSchema>;
export interface MonthlyExpense extends MonthlyExpenseInput {
  expenseMonth: string;
  updatedAt: string;
}
export interface MonthlyProfitContract extends ContractMargin {
  id: number;
  contractNo: string;
  title: string;
  buyerName: string | null;
}
export interface MonthlyProfitSummary {
  contractCount: number;
  pendingCostCount: number;
  actualAmountCents: number;
  procurementCostCents: number | null;
  knownMarginCents: number;
  marginCents: number | null;
  expenseCents: number | null;
  profitCents: number | null;
}
export interface MonthlyProfitTrendPoint {
  month: string;
  expenseStatus: MonthlyExpense['status'] | null;
  summary: MonthlyProfitSummary;
}
export interface MonthlyProfitSignals {
  completeMonth: boolean;
  expenseCoverageRatio: number | null;
  coverageNote: string;
  weightedMarginRatePct: number | null;
  previousSixMonthsRatePct: number | null;
  clues: string[];
}
export interface MonthlyProfitDecompositionRow {
  label: string;
  previousQuantity: number;
  currentQuantity: number;
  priceEffectCents: number;
  quantityEffectCents: number;
  costEffectCents: number;
}
export interface MonthlyProfitDecomposition {
  month: string;
  previousMonth: string;
  comparable: boolean;
  note: string;
  items: MonthlyProfitDecompositionRow[];
  previousNonComparableCents: number;
  currentNonComparableCents: number;
  mixEffectCents: number;
  previousReconciliationCents: number;
  currentReconciliationCents: number;
  reconciliationEffectCents: number;
  salesChangeCents: number;
  explainedSalesChangeCents: number;
}
export interface MonthlyProfit {
  month: string;
  expense: MonthlyExpense | null;
  summary: MonthlyProfitSummary;
  /** 所选月向前的平台配置窗口，沿用同一毛利及费用确认口径。 */
  trend: MonthlyProfitTrendPoint[];
  signals: MonthlyProfitSignals;
  items: MonthlyProfitContract[];
  total: number;
  page: number;
  pageSize: number;
}
