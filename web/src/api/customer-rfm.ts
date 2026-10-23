import type { CustomerRfmFilters, CustomerRfmReport, CustomerRfmDetails } from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export function getCustomerRfm(query: CustomerRfmFilters, signal?: AbortSignal) {
  return apiRequest<CustomerRfmReport>(`/api/v1/customer-rfm${buildQuery(query)}`, { signal });
}
export function getCustomerRfmDetails(
  query: CustomerRfmFilters & { customerId: number },
  signal?: AbortSignal,
) {
  return apiRequest<CustomerRfmDetails>(`/api/v1/customer-rfm/details${buildQuery(query)}`, {
    signal,
  });
}
