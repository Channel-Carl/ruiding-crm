import { Hono } from 'hono';
import {
  monthlyExpenseInputSchema,
  monthlyProfitQuerySchema,
  profitMonthSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { requireAuth, requireModule } from '../../middleware/session';
import { loadActor, requestIpHash } from '../../lib/actor';
import { nowUtc } from '../../lib/constants';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { MonthlyProfitService } from './monthly-profit.service';

export const monthlyProfitRoutes = new Hono<AppBindings>();
monthlyProfitRoutes.use('/monthly-profit', requireAuth);
monthlyProfitRoutes.use('/monthly-profit/*', requireAuth);

monthlyProfitRoutes.get('/monthly-profit', requireModule('monthly_profit', 'view'), async (c) => {
  const query = parseQuery(monthlyProfitQuerySchema, c.req.query());
  return c.json(success(await new MonthlyProfitService(c.env.DB).get(query), c.get('requestId')));
});

monthlyProfitRoutes.put(
  '/monthly-profit/:month/expenses',
  requireModule('monthly_profit', 'edit'),
  async (c) => {
    const month = parseQuery(profitMonthSchema, c.req.param('month'));
    const values = await parseJson(c.req.raw, monthlyExpenseInputSchema);
    const actor = await loadActor(c.env.DB, c.get('account')?.id, c.get('actor'));
    const result = await new MonthlyProfitService(c.env.DB).saveExpense({
      month,
      values,
      actorId: actor.id,
      now: nowUtc(),
      requestId: c.get('requestId'),
      ipHash: await requestIpHash(c.req.raw, c.env),
    });
    return c.json(success(result, c.get('requestId')));
  },
);
