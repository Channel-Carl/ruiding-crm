import type {
  DashboardSummary,
  DashboardFunnelStage,
  DashboardProvinceRow,
  DashboardOrgRankRow,
  DashboardWarrantyPreview,
  DashboardPaymentPreview,
} from '@ruiding/shared';
import { apiRequest } from './client';

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export type DashboardResponse = DashboardSummary & {
  items?: Array<{ id: number; title: string; dueAt: string; priority: string }>;
  funnel?: DashboardFunnelStage[];
  provinces?: DashboardProvinceRow[];
  keyOrganizationRanking?: DashboardOrgRankRow[];
  warrantyPreview?: DashboardWarrantyPreview[];
  paymentPreview?: DashboardPaymentPreview[];
};

export async function getDashboardSummary(params?: { asOf?: string }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/summary${query(params ?? {})}`);
}

export async function getDashboardPipeline(params?: { asOf?: string }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/pipeline${query(params ?? {})}`);
}

export async function getDashboardForecast(params?: { asOf?: string; months?: number }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/forecast${query(params ?? {})}`);
}

export async function getDashboardCoverage(params?: { asOf?: string }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/coverage${query(params ?? {})}`);
}

export async function getDashboardDistribution(params?: {
  asOf?: string;
  dimension?: 'product' | 'researchTopic';
}) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/distribution${query(params ?? {})}`);
}

export async function getDashboardFinance(params?: { asOf?: string }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/finance${query(params ?? {})}`);
}

export async function getDashboardService(params?: { asOf?: string }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/service${query(params ?? {})}`);
}

export async function getDashboardMyWork(params?: { asOf?: string }) {
  return apiRequest<DashboardResponse>(`/api/v1/dashboard/my-work${query(params ?? {})}`);
}
