import { Hono } from 'hono';
import { procurementCostAnalysisQuerySchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseQuery } from '../../lib/parse-query';
import { requireAuth, requireModule } from '../../middleware/session';
import { ProcurementPricingAnalysisService } from './procurement-pricing-analysis.service';

export const procurementPricingAnalysisRoutes = new Hono<AppBindings>();

procurementPricingAnalysisRoutes.get(
  '/procurement-cost-analysis',
  requireAuth,
  requireModule('procurement', 'view'),
  async (c) => {
    const query = parseQuery(procurementCostAnalysisQuerySchema, {
      productId: c.req.query('productId') || undefined,
      supplierId: c.req.query('supplierId') || undefined,
      brand: c.req.query('brand') || undefined,
      category: c.req.query('category') || undefined,
      q: c.req.query('q') || undefined,
      startDate: c.req.query('startDate') || undefined,
      endDate: c.req.query('endDate') || undefined,
      page: c.req.query('page') || undefined,
      pageSize: c.req.query('pageSize') || undefined,
    });

    const service = new ProcurementPricingAnalysisService(c.env.DB);
    const result = await service.getProcurementCostAnalysis(query);

    return c.json(success(result, c.get('requestId')));
  },
);
