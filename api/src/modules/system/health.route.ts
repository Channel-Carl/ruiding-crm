import { Hono } from 'hono';
import { healthDataSchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { AppError } from '../../lib/errors';
import { checkDatabase } from './health.service';

export const healthRoutes = new Hono<AppBindings>();

healthRoutes.get('/health', async (c) => {
  const reachable = await checkDatabase(c.env.DB);
  const payload = healthDataSchema.parse({
    status: reachable ? 'ok' : 'degraded',
    version: c.env.APP_VERSION,
    environment: c.env.ENVIRONMENT,
    database: reachable ? 'reachable' : 'unreachable',
  });

  if (!reachable) {
    throw new AppError('DATABASE_UNAVAILABLE', '数据库暂时不可用');
  }

  return c.json(success(payload, c.get('requestId')));
});
