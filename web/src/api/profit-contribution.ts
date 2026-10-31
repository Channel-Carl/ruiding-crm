import type { ContributionDetails, ProfitContribution } from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export interface ContributionFilters {
  granularity?: 'month' | 'quarter' | 'year';
  dimension: 'brand' | 'product';
  startMonth: string;
  endMonth: string;
  includeAfterSales: boolean;
  q: string;
  stockAgeDays?: number;
  repairCount?: number;
  highSalesCents?: number;
  highMarginRatePct?: number;
  page?: number;
  pageSize?: number;
}
export function getProfitContribution(filters: ContributionFilters, signal?: AbortSignal) {
  return apiRequest<ProfitContribution>(
    `/api/v1/profit-contribution${buildQuery({ ...filters })}`,
    { signal },
  );
}
export function getContributionDetails(
  filters: ContributionFilters,
  groupKey: string,
  signal?: AbortSignal,
) {
  return apiRequest<ContributionDetails>(
    `/api/v1/profit-contribution/details${buildQuery({ ...filters, groupKey })}`,
    { signal },
  );
}
