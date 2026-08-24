import type { ListEnvelope, PageInfo, SuccessEnvelope } from '@ruiding/shared';

export function createRequestId(): string {
  return `req_${crypto.randomUUID()}`;
}

export function success<T>(data: T, requestId: string): SuccessEnvelope<T> {
  return { data, requestId };
}

export function successList<T>(data: T[], page: PageInfo, requestId: string): ListEnvelope<T> {
  return { data, page, requestId };
}
