import { ElMessage } from 'element-plus';
import type { ErrorEnvelope, SuccessEnvelope } from '@ruiding/shared';
import { traceRequest, traceApiError } from '../lib/feedback-trace';
import { beginRequest } from '../lib/request-activity';

/** Serialises list query params, skipping null, undefined and empty values. */
export function buildQuery(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly envelope: ErrorEnvelope;

  constructor(status: number, envelope: ErrorEnvelope) {
    super(envelope.error.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.envelope = envelope;
  }
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const finishRequest = beginRequest();
  try {
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const method = (init.method ?? 'GET').toUpperCase();
    traceRequest(path, method);
    let response: Response;
    let body: SuccessEnvelope<T> | ErrorEnvelope;
    try {
      response = await fetch(path, {
        ...init,
        headers,
        credentials: 'include',
      });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        traceApiError(path, method, 0);
      throw error;
    }
    try {
      body = (await response.json()) as SuccessEnvelope<T> | ErrorEnvelope;
    } catch (error) {
      traceApiError(path, method, response.status, undefined, response.headers.get('X-Request-Id'));
      throw error;
    }
    if (!response.ok || 'error' in body) {
      const envelope: ErrorEnvelope =
        'error' in body
          ? body
          : {
              error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试' },
              requestId: response.headers.get('X-Request-Id') ?? 'req_unknown',
            };
      traceApiError(path, method, response.status, envelope.error.code, envelope.requestId);
      throw new ApiClientError(response.status, envelope);
    }

    const data = body.data;
    if (
      data &&
      typeof data === 'object' &&
      'fieldWarnings' in data &&
      Array.isArray(data.fieldWarnings)
    ) {
      const warnings = data.fieldWarnings.filter((item): item is string => typeof item === 'string');
      if (warnings.length)
        ElMessage({ type: 'warning', message: warnings.join('；'), duration: 8000, showClose: true });
    }
    return data;
  } finally {
    finishRequest();
  }
}
