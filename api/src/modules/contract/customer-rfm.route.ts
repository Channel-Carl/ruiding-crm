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
import { shanghaiToday } from '../../lib/payment-status';
import { addMonthsToBusinessDate } from '@ruiding/shared';

export const customerRfmRoutes = new Hono<AppBindings>();
async function effectiveRfmQuery(c: Context<AppBindings>) {
  const today = shanghaiToday(new Date().toISOString());
  const start = addMonthsToBusinessDate(`${today.slice(0, 7)}-01`, -11);
  const query = {
    partyRole: 'end_user',
    recentDays: '365',
    frequentCount: '2',
    highAmountCents: '10000000',
    startDate: start,
    endDate: today,
    pageSize: '20',
    sortOrder: 'descending',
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
  return c.json(
    success(
      await new CustomerRfmService(c.env.DB).get(
        query,
        (await loadContractFieldAccess(c.env.DB, c.get('account'))).buyer,
      ),
      c.get('requestId'),
    ),
  );
});
customerRfmRoutes.get('/customer-rfm/details', async (c) => {
  const query = parseQuery(customerRfmDetailsQuerySchema, await effectiveRfmQuery(c));
  return c.json(success(await new CustomerRfmService(c.env.DB).details(query), c.get('requestId')));
});
