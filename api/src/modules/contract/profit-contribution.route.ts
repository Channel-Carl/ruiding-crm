import { Hono } from 'hono';
import { profitContributionQuerySchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { hasModulePermission, requireAuth, requireModule } from '../../middleware/session';
import { AppError } from '../../lib/errors';
import { success } from '../../lib/envelope';
import { parseQuery } from '../../lib/parse-query';
import { ProfitContributionService } from './profit-contribution.service';

export const profitContributionRoutes = new Hono<AppBindings>();
async function reportAccess(db: D1Database, account: { id: number; isAdmin: number } | undefined) {
  const [inventory, repairs] = await Promise.all([
    hasModulePermission(db, account, 'inventory', 'view'),
    hasModulePermission(db, account, 'service', 'view'),
  ]);
  return { inventory, repairs };
}
profitContributionRoutes.use(
  '/profit-contribution',
  requireAuth,
  requireModule('monthly_profit', 'view'),
);
profitContributionRoutes.use(
  '/profit-contribution/*',
  requireAuth,
  requireModule('monthly_profit', 'view'),
);
profitContributionRoutes.get('/profit-contribution', async (c) => {
  const query = parseQuery(profitContributionQuerySchema, c.req.query());
  const access = await reportAccess(c.env.DB, c.get('account'));
  if (query.includeAfterSales && !access.repairs)
    throw new AppError('FORBIDDEN', '计算售后消耗需要售后查看权限');
  return c.json(
    success(await new ProfitContributionService(c.env.DB).get(query, access), c.get('requestId')),
  );
});
profitContributionRoutes.get('/profit-contribution/details', async (c) => {
  const query = parseQuery(profitContributionQuerySchema, c.req.query());
  return c.json(
    success(
      await new ProfitContributionService(c.env.DB).details(
        query,
        await reportAccess(c.env.DB, c.get('account')),
      ),
      c.get('requestId'),
    ),
  );
});
