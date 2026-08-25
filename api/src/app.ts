import { Hono } from 'hono';
import type { AppBindings } from './env';
import { handleError, handleNotFound } from './middleware/error-handler';
import { requestContext } from './middleware/request-context';
import { originGuard } from './middleware/origin';
import { sessionGuard } from './middleware/session';
import { healthRoutes } from './modules/system/health.route';
import { authRoutes } from './modules/auth/auth.route';
import { systemRoutes } from './modules/system/system.route';
import { catalogRoutes } from './modules/catalog/catalog.route';
import { organizationRoutes } from './modules/organization/organization.route';
import { contactRoutes } from './modules/contact/contact.route';
import { foundationRoutes } from './modules/foundation/foundation.route';
import { researchProjectRoutes } from './modules/research/research-project.route';
import { procurementNeedRoutes } from './modules/research/procurement-need.route';
import { opportunityRoutes } from './modules/research/opportunity.route';
import { activityRoutes } from './modules/work/activity.route';
import { taskRoutes } from './modules/work/task.route';
import { timelineRoutes } from './modules/work/timeline.route';
import { contractRoutes } from './modules/contract/contract.route';
import { paymentRoutes } from './modules/contract/payment.route';

export function createApp() {
  const app = new Hono<AppBindings>();

  app.use('/api/*', requestContext);
  app.use('/api/*', originGuard);
  app.use('/api/*', sessionGuard);
  app.onError(handleError);
  app.notFound(handleNotFound);

  const v1 = new Hono<AppBindings>();
  v1.route('/', healthRoutes);
  v1.route('/', authRoutes);
  v1.route('/', systemRoutes);
  v1.route('/', catalogRoutes);
  v1.route('/', organizationRoutes);
  v1.route('/', contactRoutes);
  v1.route('/', foundationRoutes);
  v1.route('/', researchProjectRoutes);
  v1.route('/', procurementNeedRoutes);
  v1.route('/', opportunityRoutes);
  v1.route('/', activityRoutes);
  v1.route('/', taskRoutes);
  v1.route('/', timelineRoutes);
  v1.route('/', contractRoutes);
  v1.route('/', paymentRoutes);
  app.route('/api/v1', v1);

  return app;
}

export const app = createApp();
