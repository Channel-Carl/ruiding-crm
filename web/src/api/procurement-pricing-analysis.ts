import type {
  ProcurementCostAnalysisQuery,
  ProcurementCostAnalysisResult,
} from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export interface ProcurementCostAnalysisRequestParams {
  productId?: number;
  supplierId?: number;
  brand?: string;
  category?: string;
  q?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
}

export async function fetchProcurementCostAnalysis(
  params: ProcurementCostAnalysisRequestParams = {},
): Promise<ProcurementCostAnalysisResult> {
  const query = buildQuery(params as Record<string, unknown>);
  return apiRequest<ProcurementCostAnalysisResult>(`/api/v1/procurement-cost-analysis${query}`);
}
