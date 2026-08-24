import { ERROR_HTTP_STATUS, type ErrorCode, type ErrorEnvelope } from '@ruiding/shared';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fields?: Record<string, string>;

  constructor(code: ErrorCode, message: string, fields?: Record<string, string>) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_HTTP_STATUS[code];
    this.fields = fields;
  }
}

export function errorEnvelope(
  requestId: string,
  code: ErrorCode,
  message: string,
  fields?: Record<string, string>,
): ErrorEnvelope {
  return {
    error: {
      code,
      message,
      ...(fields ? { fields } : {}),
    },
    requestId,
  };
}

export function publicErrorMessage(error: unknown): { code: ErrorCode; message: string } {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message };
  }
  return { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试' };
}
