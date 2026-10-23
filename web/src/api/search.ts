import type { SearchResult } from '@ruiding/shared';
import { apiRequest } from './client';

export async function globalSearch(q: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ q });
  return apiRequest<SearchResult>(`/api/v1/search?${params.toString()}`, { signal });
}
