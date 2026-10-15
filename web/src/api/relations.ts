import type { RelationEntityType, RelationGraph } from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export function getRelations(
  type: RelationEntityType,
  id: string,
  history: boolean,
  scope: 'chain' | 'neighbors' = 'chain',
  page = 1,
  signal?: AbortSignal,
) {
  return apiRequest<RelationGraph>(
    `/api/v1/relations${buildQuery({ type, id, history: String(history), scope, page })}`,
    { signal },
  );
}
