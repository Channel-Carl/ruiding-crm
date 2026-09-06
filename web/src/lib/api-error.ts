import { formatErrorFields } from '@ruiding/shared';
import { ApiClientError } from '../api/client';

export const FORBIDDEN_EMPTY_TEXT = '暂无';

export function isForbiddenApiError(error: unknown): boolean {
  return (
    error instanceof ApiClientError &&
    (error.envelope.error.code === 'FORBIDDEN' || error.status === 403)
  );
}

export function formatApiError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiClientError)) {
    return fallback;
  }
  const { message, fields } = error.envelope.error;
  return formatErrorFields(message, fields) || fallback;
}

export function parseContentLoadFailure(
  error: unknown,
  fallback: string,
): { errorMessage: string; forbiddenEmpty: boolean } {
  if (isForbiddenApiError(error)) {
    return { errorMessage: '', forbiddenEmpty: true };
  }
  return { errorMessage: formatApiError(error, fallback), forbiddenEmpty: false };
}

export function contentEmptyDescription(forbiddenEmpty: boolean, fallback: string): string {
  return forbiddenEmpty ? FORBIDDEN_EMPTY_TEXT : fallback;
}
