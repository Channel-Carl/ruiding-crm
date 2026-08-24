import { createMiddleware } from 'hono/factory';
import type { AppBindings } from '../env';
import { assertOrigin } from '../lib/origin';

export const originGuard = createMiddleware<AppBindings>(async (c, next) => {
  assertOrigin(c.req.raw, c.env.APP_ORIGIN);
  await next();
});
