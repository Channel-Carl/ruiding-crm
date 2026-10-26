import type { ReleasePublic, ListResult } from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';
export function getReleases(page = 1, pending = false, signal?: AbortSignal) {
  return apiRequest<ListResult<ReleasePublic>>(
    `/api/v1/system/releases${pending ? '/pending' : ''}${buildQuery({ page, pageSize: 20 })}`,
    { signal },
  );
}
export function readReleases(releaseIds: string[]) {
  return apiRequest<{ saved: boolean }>('/api/v1/system/releases/read', {
    method: 'POST',
    body: JSON.stringify({ releaseIds }),
  });
}
