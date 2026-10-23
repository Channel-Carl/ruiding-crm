import { Hono, type Context } from 'hono';
import { customerRfmQuerySchema, customerRfmDetailsQuerySchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import {
  requireAuth,
  requireModule,
  requireContractField,
  loadContractFieldAccess,
} from '../../middleware/session';
import { parseQuery } from '../../lib/parse-query';
import { success } from '../../lib/envelope';
import { AppError } from '../../lib/errors';
import { CustomerRfmService } from './customer-rfm.service';
import { readBusinessParameters } from '../system/business-parameters.service';
import { shanghaiToday } from '../../lib/payment-status';
import { addMonthsToBusinessDate } from '@ruiding/shared';

export const customerRfmRoutes = new Hono<AppBindings>();
async function effectiveRfmQuery(c: Context<AppBindings>) {
  const { values } = await readBusinessParameters(c.env.DB);
  const today = shanghaiToday(new Date().toISOString());
  const start = addMonthsToBusinessDate(
    `${today.slice(0, 7)}-01`,
    1 - (values['analysis.rfm_period_months'] as number),
  );
  const query = {
    partyRole: String(values['analysis.rfm_party_role']),
    recentDays: String(values['analysis.rfm_recent_days']),
    frequentCount: String(values['analysis.rfm_frequent_count']),
    highAmountCents: String(values['analysis.rfm_high_amount_cents']),
    startDate: start,
    endDate: today,
    pageSize: String(values['display.page_size']),
    sortOrder: String(values['display.sort_order']),
    ...c.req.query(),
  };
  if (
    query.partyRole === 'buyer' &&
    !(await loadContractFieldAccess(c.env.DB, c.get('account'))).buyer
  )
    throw new AppError('FORBIDDEN', '买方视角需要合同买方查看权限');
  return query;
}
for (const path of ['/customer-rfm', '/customer-rfm/*']) {
  customerRfmRoutes.use(
    path,
    requireAuth,
    requireModule('contract', 'view'),
    requireContractField('amount'),
  );
}
customerRfmRoutes.get('/customer-rfm', async (c) => {
  const query = parseQuery(customerRfmQuerySchema, await effectiveRfmQuery(c));
  return c.json(success(await new CustomerRfmService(c.env.DB).get(query), c.get('requestId')));
});
customerRfmRoutes.get('/customer-rfm/details', async (c) => {
  const query = parseQuery(customerRfmDetailsQuerySchema, await effectiveRfmQuery(c));
  return c.json(success(await new CustomerRfmService(c.env.DB).details(query), c.get('requestId')));
});
