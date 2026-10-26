import type {
  FeedbackSummary,
  FeedbackDetail,
  ListResult,
  FeedbackListQuery,
  CreateFeedbackRequest,
  PatchFeedbackRequest,
} from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';
export const listFeedback = (query: FeedbackListQuery, signal?: AbortSignal) =>
  apiRequest<ListResult<FeedbackSummary>>(`/api/v1/system/feedback${buildQuery(query)}`, {
    signal,
  });
export const getFeedback = (id: number, signal?: AbortSignal) =>
  apiRequest<FeedbackDetail>(`/api/v1/system/feedback/${id}`, { signal });
export const createFeedback = (body: CreateFeedbackRequest) =>
  apiRequest<FeedbackDetail>('/api/v1/system/feedback', {
    method: 'POST',
    body: JSON.stringify(body),
  });
export const patchFeedback = (id: number, body: PatchFeedbackRequest) =>
  apiRequest<FeedbackDetail>(`/api/v1/system/feedback/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
export const getFeedbackStats = (signal?: AbortSignal) =>
  apiRequest<{ pendingCount: number }>('/api/v1/system/feedback/stats', { signal });
