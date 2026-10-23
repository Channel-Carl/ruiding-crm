import type { PricingAnalysisResult } from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export interface PricingAnalysisRequestParams {
  archiveScope?: 'active' | 'all';
  contractStatus?: 'all' | 'signed' | 'performing' | 'completed';
  productId?: number;
  brand?: string;
  category?: string;
  q?: string;
  customerRole?: 'end_user' | 'buyer';
  customerTypes?: string;
  province?: string;
  city?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
}

export async function fetchPricingAnalysis(
  params: PricingAnalysisRequestParams = {},
): Promise<PricingAnalysisResult> {
  const query = buildQuery(params as Record<string, unknown>);
  return apiRequest<PricingAnalysisResult>(`/api/v1/pricing-analysis${query}`);
}
