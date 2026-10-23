import { Hono } from 'hono';
import { pricingAnalysisQuerySchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseQuery } from '../../lib/parse-query';
import { requireAuth, requireContractField, requireModule } from '../../middleware/session';
import { PricingAnalysisService } from './pricing-analysis.service';

export const pricingAnalysisRoutes = new Hono<AppBindings>();

const contractView = requireModule('contract', 'view');
const amountField = requireContractField('amount');

pricingAnalysisRoutes.get(
  '/pricing-analysis',
  requireAuth,
  contractView,
  amountField,
  async (c) => {
    const query = parseQuery(pricingAnalysisQuerySchema, {
      productId: c.req.query('productId') || undefined,
      brand: c.req.query('brand') || undefined,
      category: c.req.query('category') || undefined,
      q: c.req.query('q') || undefined,
      customerRole: c.req.query('customerRole') || undefined,
      archiveScope: c.req.query('archiveScope') || undefined,
      contractStatus: c.req.query('contractStatus') || undefined,
      customerTypes: c.req.query('customerTypes') || undefined,
      province: c.req.query('province') || undefined,
      city: c.req.query('city') || undefined,
      startDate: c.req.query('startDate') || undefined,
      endDate: c.req.query('endDate') || undefined,
      page: c.req.query('page') || undefined,
      pageSize: c.req.query('pageSize') || undefined,
    });

    const service = new PricingAnalysisService(c.env.DB);
    const result = await service.getPricingAnalysis(query);

    return c.json(success(result, c.get('requestId')));
  },
);
