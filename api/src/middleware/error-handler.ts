import type { ErrorHandler, NotFoundHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppBindings } from '../env';
import { AppError, errorEnvelope, publicErrorMessage } from '../lib/errors';

function requestIdFrom(c: { get: (key: 'requestId') => string | undefined }): string {
  return c.get('requestId') ?? 'req_unknown';
}

export const handleError: ErrorHandler<AppBindings> = (error, c) => {
  const requestId = requestIdFrom(c);
  const { code, message } = publicErrorMessage(error);
  const status = (error instanceof AppError ? error.status : 500) as ContentfulStatusCode;
  const fields = error instanceof AppError ? error.fields : undefined;

  if (!(error instanceof AppError)) {
    console.error(
      JSON.stringify({
        level: 'error',
        requestId,
        route: c.req.path,
        method: c.req.method,
        errorCode: code,
        detail: error instanceof Error ? error.message : String(error),
      }),
    );
  }

  return c.json(errorEnvelope(requestId, code, message, fields), status);
};

export const handleNotFound: NotFoundHandler<AppBindings> = (c) => {
  const requestId = requestIdFrom(c);
  return c.json(errorEnvelope(requestId, 'NOT_FOUND', '找不到这个页面，请返回首页或刷新后再试'), 404);
};
