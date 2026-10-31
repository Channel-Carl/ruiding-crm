import type { AccountPublic } from '@ruiding/shared';
import type { QueryFunctionContext, QueryKey } from '@tanstack/vue-query';
import type { Router } from 'vue-router';
import { getContract, contractDetailQueryKey, listContracts } from '../api/contract';
import { listContacts } from '../api/contact';
import { queryClient } from '../api/query-client';
import { listTasks } from '../api/work';
import { canIdlePrefetch, prefetchRoute, prefetchWhenIdle, resetRouteLoads } from './prefetch';
import { hasActiveRequests } from './request-activity';

type AccountModule = AccountPublic['permissions'][number]['module'];

type PrefetchDefinition = {
  queryKey: QueryKey;
  queryFn: (context: QueryFunctionContext) => Promise<unknown>;
};

export type RoutePrefetchCandidate = {
  path: string;
  module: AccountModule;
};

export const COMMON_ROUTE_CANDIDATES = [
  { path: '/workbench', module: 'work' },
  { path: '/contracts', module: 'contract' },
  { path: '/contacts', module: 'customer_map' },
] as const satisfies readonly RoutePrefetchCandidate[];

export const workbenchFirstScreenFilters: Record<string, unknown> = {
  q: undefined,
  mine: undefined,
  overdue: undefined,
  priority: undefined,
  status: undefined,
  sortDir: 'DESC',
  rootsOnly: true,
  archived: undefined,
  page: 1,
  pageSize: 20,
};

export const contractsFirstScreenFilters: Record<string, unknown> = {
  q: undefined,
  status: undefined,
  organizationUnitId: undefined,
  opportunityId: undefined,
  ownerAccountId: undefined,
  signDateFrom: undefined,
  signDateTo: undefined,
  archived: undefined,
  sort: 'statusProgress',
  page: 1,
  pageSize: 20,
};

export const contactsFirstScreenFilters: Record<string, string | undefined> = {
  q: undefined,
  organizationUnitId: undefined,
  includeDescendants: undefined,
  includeArchived: undefined,
  page: '1',
  pageSize: '20',
};

const ROUTE_DATA_PREFETCHES: Record<string, PrefetchDefinition> = {
  '/workbench': {
    queryKey: ['work', 'tasks', workbenchFirstScreenFilters],
    queryFn: ({ signal }) => listTasks(workbenchFirstScreenFilters, signal),
  },
  '/contracts': {
    queryKey: ['contracts', contractsFirstScreenFilters],
    queryFn: ({ signal }) => listContracts(contractsFirstScreenFilters, signal),
  },
  '/contacts': {
    queryKey: ['contacts', contactsFirstScreenFilters],
    queryFn: ({ signal }) => listContacts(contactsFirstScreenFilters, signal),
  },
};

const MAX_AUTO_PAGES = 2;

const preparedRoutes = new Set<string>();
const autoStartedRoutes = new Set<string>();
let autoPreparedCount = 0;
let autoGeneration = 0;
let activeAutoRun: symbol | undefined;
let cancelAutoIdle: (() => void) | undefined;
let cancelAutoResume: ReturnType<typeof setTimeout> | undefined;

function prepareRouteData(router: Router, path: string): Promise<void> {
  prefetchRoute(router, path);
  const definition = ROUTE_DATA_PREFETCHES[path];
  if (!definition || preparedRoutes.has(path)) return Promise.resolve();
  preparedRoutes.add(path);
  return queryClient
    .prefetchQuery({ queryKey: definition.queryKey, queryFn: definition.queryFn, retry: false })
    .then(() => undefined)
    .catch(() => undefined);
}

export function prefetchRouteIntent(router: Router, path: string): void {
  if (!canIdlePrefetch()) return;
  void prepareRouteData(router, path);
}

export function prefetchContractDetail(id: number): Promise<void> {
  if (!canIdlePrefetch() || !Number.isFinite(id) || id <= 0) return Promise.resolve();
  return queryClient
    .prefetchQuery({
      queryKey: contractDetailQueryKey(id),
      queryFn: ({ signal }) => getContract(id, signal),
      retry: false,
    })
    .then(() => undefined)
    .catch(() => undefined);
}

function nextAutoPath(router: Router, paths: readonly string[]): string | undefined {
  const currentPath = router.currentRoute.value.path;
  for (const path of paths) {
    if (path === currentPath) continue;
    if (preparedRoutes.has(path) || autoStartedRoutes.has(path)) continue;
    if (!ROUTE_DATA_PREFETCHES[path]) continue;
    return path;
  }
  return undefined;
}

export function scheduleAutoPrefetch(router: Router, paths: readonly string[]): void {
  cancelAutoIdle?.();
  cancelAutoIdle = undefined;
  if (cancelAutoResume) {
    clearTimeout(cancelAutoResume);
    cancelAutoResume = undefined;
  }
  if (activeAutoRun || !canIdlePrefetch()) return;
  if (autoPreparedCount >= MAX_AUTO_PAGES) return;
  if (hasActiveRequests() || queryClient.isFetching() > 0) return;

  const path = nextAutoPath(router, paths);
  if (!path) return;
  const generation = autoGeneration;
  cancelAutoIdle = prefetchWhenIdle(() => {
    cancelAutoIdle = undefined;
    if (generation !== autoGeneration || activeAutoRun) return;
    if (autoPreparedCount >= MAX_AUTO_PAGES || !canIdlePrefetch()) return;
    if (hasActiveRequests() || queryClient.isFetching() > 0) return;
    if (nextAutoPath(router, paths) !== path) return;

    autoStartedRoutes.add(path);
    autoPreparedCount += 1;
    const run = Symbol(path);
    activeAutoRun = run;
    void Promise.resolve()
      .then(() => prepareRouteData(router, path))
      .catch(() => undefined)
      .finally(() => {
        if (activeAutoRun === run) activeAutoRun = undefined;
        if (generation !== autoGeneration) return;
        cancelAutoResume = setTimeout(() => {
          cancelAutoResume = undefined;
          scheduleAutoPrefetch(router, paths);
        }, 0);
      });
  });
}

export function resetPrefetchState(): void {
  autoGeneration += 1;
  cancelAutoIdle?.();
  cancelAutoIdle = undefined;
  if (cancelAutoResume) {
    clearTimeout(cancelAutoResume);
    cancelAutoResume = undefined;
  }
  activeAutoRun = undefined;
  autoPreparedCount = 0;
  preparedRoutes.clear();
  autoStartedRoutes.clear();
  resetRouteLoads();
}
