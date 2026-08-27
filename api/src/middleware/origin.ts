import { createMiddleware } from 'hono/factory';
import type { AppBindings } from '../env';
import { assertOrigin, SAFE_MUTATING } from '../lib/origin';
import { requireIpPepper } from '../lib/actor';

export const originGuard = createMiddleware<AppBindings>(async (c, next) => {
  assertOrigin(c.req.raw, c.env.APP_ORIGIN);
  // 所有会写审计 ip_hash 的请求（含 login/setup 这类公开 POST）都要求 pepper 就位。
  if (SAFE_MUTATING.has(c.req.method.toUpperCase())) {
    requireIpPepper(c.env);
  }
  await next();
});
