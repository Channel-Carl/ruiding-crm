import type { ContributionCategory, ContributionThresholds } from '@ruiding/shared';

export function classifyContribution(
  salesCents: number,
  marginRatePct: number | null,
  thresholds: ContributionThresholds,
): ContributionCategory {
  if (salesCents <= 0) return 'no_sales';
  if (marginRatePct === null) return 'pending_cost';
  if (marginRatePct < 0) return 'loss';
  const sales = salesCents >= thresholds.highSalesCents ? 'high_sales' : 'low_sales';
  const margin = marginRatePct >= thresholds.highMarginRatePct ? 'high_margin' : 'low_margin';
  return `${sales}_${margin}`;
}
