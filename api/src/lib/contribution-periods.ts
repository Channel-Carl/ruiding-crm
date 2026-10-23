import type { ContributionTrendPoint } from '@ruiding/shared';
import { sumProfitAmounts } from './profit-math';

/** Aggregate precise amounts once on the server; ratios are recomputed from totals. */
export function contributionPeriods(
  points: ContributionTrendPoint[],
  granularity: 'month' | 'quarter' | 'year',
) {
  if (granularity === 'month') return points;
  const groups = new Map<string, ContributionTrendPoint[]>();
  for (const point of points) {
    const year = point.month.slice(0, 4);
    const period =
      granularity === 'year' ? year : `${year}-Q${Math.ceil(Number(point.month.slice(5, 7)) / 3)}`;
    const group = groups.get(period) ?? [];
    group.push(point);
    groups.set(period, group);
  }
  return [...groups].map(([month, entries]) => {
    const salesCents = sumProfitAmounts(entries.map((entry) => entry.salesCents));
    const procurementCostCents = entries.some((entry) => entry.procurementCostCents === null)
      ? null
      : sumProfitAmounts(entries.map((entry) => entry.procurementCostCents!));
    const marginCents = entries.some((entry) => entry.marginCents === null)
      ? null
      : sumProfitAmounts(entries.map((entry) => entry.marginCents!));
    return {
      month,
      salesCents,
      procurementCostCents,
      marginCents,
      marginRatePct:
        marginCents === null || salesCents === 0 ? null : (marginCents / salesCents) * 100,
    };
  });
}
