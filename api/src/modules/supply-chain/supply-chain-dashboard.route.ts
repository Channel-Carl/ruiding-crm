import { Hono } from 'hono';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { requireAuth } from '../../middleware/session';
import { AppError } from '../../lib/errors';
import {
  SupplyChainDashboardService,
  type SupplyChainDashboardAccess,
} from './supply-chain-dashboard.service';

export const supplyChainDashboardRoutes = new Hono<AppBindings>();

supplyChainDashboardRoutes.get('/supply-chain/dashboard', requireAuth, async (c) => {
  const account = c.get('account');
  if (!account) {
    throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
  }

  const access: SupplyChainDashboardAccess =
    account.isAdmin === 1
      ? { demand: true, procurement: true, inventory: true, delivery: true, cost: true }
      : await loadDashboardAccess(c.env.DB, account.id);

  if (!Object.values(access).some(Boolean)) {
    throw new AppError('FORBIDDEN', '您没有查看供应链看板的权限。');
  }

  const service = new SupplyChainDashboardService(c.env.DB);
  const data = await service.getDashboardSummary(access);

  return c.json(success(data, c.get('requestId')));
});

async function loadDashboardAccess(
  db: D1Database,
  accountId: number,
): Promise<SupplyChainDashboardAccess> {
  const rows = await db
    .prepare(
      `SELECT module, can_view
       FROM account_permission
       WHERE account_id = ?
         AND module IN ('procurement', 'inventory', 'delivery', 'contract', 'supply_cost')`,
    )
    .bind(accountId)
    .all<{ module: string; can_view: number }>();
  const modules = new Set(
    (rows.results ?? []).filter((row) => row.can_view === 1).map((row) => row.module),
  );
  return {
    demand: modules.has('contract') || modules.has('inventory'),
    procurement: modules.has('procurement'),
    inventory: modules.has('inventory'),
    delivery: modules.has('delivery'),
    cost: modules.has('supply_cost'),
  };
}
