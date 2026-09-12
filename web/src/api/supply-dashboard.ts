import { apiRequest } from './client';
import type { SupplyChainDashboardSummary } from '@ruiding/shared';

export async function fetchSupplyChainDashboard() {
  return apiRequest<SupplyChainDashboardSummary>('/api/v1/supply-chain/dashboard');
}
