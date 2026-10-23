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
import { opportunityRoutes } from './modules/research/opportunity.route';
import { activityRoutes } from './modules/work/activity.route';
import { taskRoutes } from './modules/work/task.route';
import { timelineRoutes } from './modules/work/timeline.route';
import { contractRoutes } from './modules/contract/contract.route';
import { monthlyProfitRoutes } from './modules/contract/monthly-profit.route';
import { profitContributionRoutes } from './modules/contract/profit-contribution.route';
import { customerRfmRoutes } from './modules/contract/customer-rfm.route';
import { paymentRoutes } from './modules/contract/payment.route';
import { assetRoutes } from './modules/asset/asset.route';
import { serviceCaseRoutes } from './modules/service/service-case.route';
import { dashboardRoutes } from './modules/dashboard/dashboard.route';
import { notificationRoutes } from './modules/notification/notification.route';
import { searchRoutes } from './modules/search/search.route';
import { pricingAnalysisRoutes } from './modules/catalog/pricing-analysis.route';
import { procurementPricingAnalysisRoutes } from './modules/catalog/procurement-pricing-analysis.route';
import { supplierRoutes } from './modules/procurement/supplier.route';
import { inventoryRoutes } from './modules/inventory/inventory.route';
import { procurementRoutes } from './modules/procurement/procurement.route';
import { deliveryRoutes } from './modules/delivery/delivery.route';
import { relationsRoutes } from './modules/relations/relations.route';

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
  v1.route('/', pricingAnalysisRoutes);
  v1.route('/', procurementPricingAnalysisRoutes);
  v1.route('/', organizationRoutes);
  v1.route('/', contactRoutes);
  v1.route('/', foundationRoutes);
  v1.route('/', opportunityRoutes);
  v1.route('/', activityRoutes);
  v1.route('/', taskRoutes);
  v1.route('/', timelineRoutes);
  v1.route('/', contractRoutes);
  v1.route('/', monthlyProfitRoutes);
  v1.route('/', profitContributionRoutes);
  v1.route('/', customerRfmRoutes);
  v1.route('/', paymentRoutes);
  v1.route('/', assetRoutes);
  v1.route('/', serviceCaseRoutes);
  v1.route('/', dashboardRoutes);
  v1.route('/', notificationRoutes);
  v1.route('/', searchRoutes);
  v1.route('/', supplierRoutes);
  v1.route('/', inventoryRoutes);
  v1.route('/', procurementRoutes);
  v1.route('/', deliveryRoutes);
  v1.route('/', relationsRoutes);
  app.route('/api/v1', v1);

  return app;
}

export const app = createApp();
