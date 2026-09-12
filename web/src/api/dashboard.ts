import type {
  DashboardSummary,
  DashboardFunnelStage,
  DashboardProvinceRow,
  DashboardOrgRankRow,
  DashboardWarrantyPreview,
  DashboardPaymentPreview,
} from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export type DashboardResponse = DashboardSummary & {
  items?: Array<{ id: number; title: string; dueAt: string; priority: string }>;
  funnel?: DashboardFunnelStage[];
  provinces?: DashboardProvinceRow[];
  keyOrganizationRanking?: DashboardOrgRankRow[];
  warrantyPreview?: DashboardWarrantyPreview[];
  paymentPreview?: DashboardPaymentPreview[];
};

export async function getDashboardSummary(params?: { asOf?: string }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/summary${buildQuery(params ?? {})}`);
}

export async function getDashboardCoverage(params?: { asOf?: string }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/coverage${buildQuery(params ?? {})}`);
}

export async function getDashboardDistribution(params?: {
  asOf?: string;
  dimension?: 'product' | 'researchTopic';
}) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/distribution${buildQuery(params ?? {})}`);
}

export async function getDashboardFinance(params?: { asOf?: string }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/finance${buildQuery(params ?? {})}`);
}

export async function getDashboardService(params?: { asOf?: string }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/service${buildQuery(params ?? {})}`);
}

export async function getDashboardMyWork(params?: { asOf?: string }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/my-work${buildQuery(params ?? {})}`);
}
