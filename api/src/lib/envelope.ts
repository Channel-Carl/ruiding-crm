import type { SuccessEnvelope } from '@ruiding/shared';

export function createRequestId(): string {
  return `req_${crypto.randomUUID()}`;
}

export function success<T>(data: T, requestId: string): SuccessEnvelope<T> {
  return { data, requestId };
}
