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

monthlyProfitRoutes.get(
  '/monthly-profit/decomposition',
  requireModule('monthly_profit', 'view'),
  async (c) => {
    const query = parseQuery(monthlyProfitQuerySchema, c.req.query());
    return c.json(
      success(
        await new MonthlyProfitService(c.env.DB).decomposition(query.month),
        c.get('requestId'),
      ),
    );
  },
);

monthlyProfitRoutes.get(
  '/monthly-profit/export',
  requireModule('monthly_profit', 'view'),
  async (c) => {
    const query = parseQuery(monthlyProfitQuerySchema, c.req.query());
    const report = await new MonthlyProfitService(c.env.DB).exportContracts(query.month);
    const rows: (string | number | null)[][] = [
      [
        '月份',
        '合同号',
        '合同名称',
        '买方',
        '实际合同额（元）',
        '采购成本（元）',
        '合同毛利（元）',
        '全月费用（元）',
        '核算说明',
      ],
      ...report.items.map((row) => [
        report.month,
        row.contractNo,
        row.title,
        row.buyerName,
        row.actualAmountCents / 100,
        row.procurementCostCents === null ? null : row.procurementCostCents / 100,
        row.marginCents === null ? null : row.marginCents / 100,
        null,
        row.problems.join('；') || (row.status === 'estimated' ? '预计毛利' : '已核算'),
      ]),
      [
        report.month,
        '全月经营费用',
        null,
        null,
        null,
        null,
        null,
        report.summary.expenseCents === null ? null : report.summary.expenseCents / 100,
        report.expense?.status === 'confirmed' ? '已确认，不分摊到合同' : '待核实，不分摊到合同',
      ],
    ];
    const csv = rows
      .map((row) =>
        row
          .map((value) => {
            const text = String(value ?? '');
            // Spreadsheet formula protection applies to text, never to numeric amounts.
            const safe =
              typeof value === 'string' && /^[=+\-@\t\r\n]/.test(text) ? "'" + text : text;
            return '"' + safe.replace(/"/g, '""') + '"';
          })
          .join(','),
      )
      .join('\r\n');
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="monthly-profit-${report.month}.csv"`);
    c.header('Cache-Control', 'no-store');
    return c.body('\uFEFF' + csv);
  },
);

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
