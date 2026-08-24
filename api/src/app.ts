import { Hono } from 'hono';
import type { AppBindings } from './env';
import { handleError, handleNotFound } from './middleware/error-handler';
import { requestContext } from './middleware/request-context';
import { healthRoutes } from './modules/system/health.route';

export function createApp() {
  const app = new Hono<AppBindings>();

  app.use('/api/*', requestContext);
  app.onError(handleError);
  app.notFound(handleNotFound);

  const v1 = new Hono<AppBindings>();
  v1.route('/', healthRoutes);
  app.route('/api/v1', v1);

  return app;
}

export const app = createApp();
