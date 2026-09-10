import { Hono } from 'hono';
import { healthDataSchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { AppError } from '../../lib/errors';
import { checkDatabase } from './health.service';

export const healthRoutes = new Hono<AppBindings>();

healthRoutes.get('/health', async (c) => {
  const reachable = await checkDatabase(c.env.DB);
  // 2026-08-26 安全审计 L-5：公开端点不再暴露版本号与环境标识。
  const payload = healthDataSchema.parse({
    status: reachable ? 'ok' : 'degraded',
    database: reachable ? 'reachable' : 'unreachable',
  });

  if (!reachable) {
    throw new AppError('DATABASE_UNAVAILABLE', '数据库暂时连不上，请稍后刷新再试');
  }

  return c.json(success(payload, c.get('requestId')));
});
