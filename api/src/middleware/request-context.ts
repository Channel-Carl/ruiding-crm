import { createMiddleware } from 'hono/factory';
import type { AppBindings } from '../env';
import { createRequestId } from '../lib/envelope';

const API_SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

export const requestContext = createMiddleware<AppBindings>(async (c, next) => {
  const incoming = c.req.header('X-Request-Id');
  const requestId =
    incoming && /^req_[0-9a-fA-F-]{8,64}$/.test(incoming) ? incoming : createRequestId();
  c.set('requestId', requestId);
  c.header('X-Request-Id', requestId);
  for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
    c.header(name, value);
  }
  await next();
});
