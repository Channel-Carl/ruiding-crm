import { QueryClient } from '@tanstack/vue-query';

// One client for navigation prefetches, pages and session-bound cache cleanup.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 10 * 60 * 1000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});
