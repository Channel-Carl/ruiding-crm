import { ElMessage } from 'element-plus';
import type { ErrorEnvelope, SuccessEnvelope } from '@ruiding/shared';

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
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  const body = (await response.json()) as SuccessEnvelope<T> | ErrorEnvelope;
  if (!response.ok || 'error' in body) {
    const envelope: ErrorEnvelope =
      'error' in body
        ? body
        : {
            error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试' },
            requestId: response.headers.get('X-Request-Id') ?? 'req_unknown',
          };
    throw new ApiClientError(response.status, envelope);
  }

  const data = body.data;
  if (data && typeof data === 'object' && 'fieldWarnings' in data && Array.isArray(data.fieldWarnings)) {
    const warnings = data.fieldWarnings.filter((item): item is string => typeof item === 'string');
    if (warnings.length) ElMessage({ type: 'warning', message: warnings.join('；'), duration: 8000, showClose: true });
  }
  return data;
}
