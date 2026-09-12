import { Hono } from 'hono';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { requireAuth } from '../../middleware/session';
import { AppError } from '../../lib/errors';
import { SupplyChainDashboardService } from './supply-chain-dashboard.service';

export const supplyChainDashboardRoutes = new Hono<AppBindings>();

supplyChainDashboardRoutes.get('/supply-chain/dashboard', requireAuth, async (c) => {
  const account = c.get('account');
  if (!account) {
    throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
  }

  // 权限检查：必须有至少一个供应链或合同权限
  if (account.isAdmin !== 1) {
    const permRow = await c.env.DB
      .prepare(
        `SELECT MAX(can_view) AS can_view FROM account_permission
         WHERE account_id = ? AND module IN ('procurement', 'inventory', 'delivery', 'contract', 'supply_cost')`,
      )
      .bind(account.id)
      .first<{ can_view: number | null }>();

    if (permRow?.can_view !== 1) {
      throw new AppError('FORBIDDEN', '您没有查看供应链看板的权限。');
    }
  }

  // 检查是否有成本权限
  let canViewCost = account.isAdmin === 1;
  if (!canViewCost) {
    const costRow = await c.env.DB
      .prepare(
        `SELECT can_view FROM account_permission WHERE account_id = ? AND module = 'supply_cost'`,
      )
      .bind(account.id)
      .first<{ can_view: number }>();
    canViewCost = costRow?.can_view === 1;
  }

  const service = new SupplyChainDashboardService(c.env.DB);
  const data = await service.getDashboardSummary();

  // 如果无成本权限，裁剪掉成本敏感指标
  if (!canViewCost) {
    data.costSummary = {
      unconfirmedItemCount: 0,
      confirmedItemCount: 0,
      unallocatedComponentCount: 0,
    };
    data.riskItems = data.riskItems.filter((item) => item.type !== 'unconfirmed_cost');
  }

  return c.json(success(data, c.get('requestId')));
});
