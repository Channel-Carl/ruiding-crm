import type { QueryClient, QueryFilters } from '@tanstack/vue-query';

export type ContractChangeScope =
  | 'draft'
  | 'actual-amount'
  | 'warranty'
  | 'invoice'
  | 'sign'
  | 'start'
  | 'complete'
  | 'cancel'
  | 'archive'
  | 'receipt'
  | 'shipment'
  | 'item-link'
  | 'service-case';

const AFFECTED_QUERY_KEYS: Record<ContractChangeScope, readonly string[]> = {
  draft: ['contracts', 'dashboard', 'customer-rfm', 'profit-contribution', 'opportunities'],
  'actual-amount': ['contracts', 'dashboard', 'customer-rfm', 'profit-contribution'],
  warranty: ['contracts', 'assets'],
  invoice: ['contracts'],
  sign: ['contracts', 'dashboard', 'opportunities', 'assets'],
  start: ['contracts', 'dashboard'],
  complete: ['contracts', 'dashboard', 'assets', 'service-cases', 'inventory'],
  cancel: [
    'contracts',
    'dashboard',
    'assets',
    'inventory',
    'service-cases',
    'opportunities',
    'customer-rfm',
    'profit-contribution',
  ],
  archive: ['contracts', 'dashboard', 'customer-rfm'],
  receipt: ['contracts', 'dashboard', 'customer-rfm'],
  shipment: ['contracts', 'dashboard', 'assets', 'inventory', 'deliveries'],
  'item-link': ['contracts', 'assets', 'inventory'],
  'service-case': ['service-cases', 'dashboard'],
};

/**
 * Clears reads known to be outdated by a confirmed contract write. Old list,
 * statistics and summary data must not be shown again after the write. Inactive
 * results are removed; active queries are reset and refetched so their observers
 * clear the old values immediately. The authoritative contract detail is kept
 * and updated by the caller from the write response.
 * Callers must not wait for this before reporting success.
 */
export function clearContractReads(
  queryClient: QueryClient,
  scope: ContractChangeScope,
): Promise<void> {
  const refreshes: Promise<void>[] = [];
  for (const key of AFFECTED_QUERY_KEYS[scope]) {
    const filters = {
      queryKey: [key],
      predicate: (query) => key !== 'contracts' || query.queryKey[1] !== 'detail',
    } satisfies QueryFilters;
    queryClient.removeQueries({ ...filters, type: 'inactive' });
    refreshes.push(queryClient.resetQueries({ ...filters, type: 'active' }));
  }
  return Promise.all(refreshes).then(() => undefined);
}
