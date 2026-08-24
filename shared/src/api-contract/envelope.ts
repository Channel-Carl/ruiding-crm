export interface PageInfo {
  cursor: string | null;
  nextCursor: string | null;
  limit: number;
}

export interface SuccessEnvelope<T> {
  data: T;
  requestId: string;
}

export interface ListEnvelope<T> {
  data: T[];
  page: PageInfo;
  requestId: string;
}

export interface ErrorBody {
  code: string;
  message: string;
  fields?: Record<string, string>;
}

export interface ErrorEnvelope {
  error: ErrorBody;
  requestId: string;
}
