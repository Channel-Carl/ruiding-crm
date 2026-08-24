import { Hono } from 'hono';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { loadActor } from '../../lib/actor';
import { requireAuth, requireModule } from '../../middleware/session';
import { FoundationService } from './foundation.service';

export const foundationRoutes = new Hono<AppBindings>();

foundationRoutes.get('/dashboard/foundation', requireAuth, requireModule('dashboard', 'view'), async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const canViewCustomerMap =
    actor.is_admin === 1 ||
    (await c.env.DB.prepare(
      `SELECT can_view FROM account_permission WHERE account_id = ? AND module = 'customer_map'`,
    )
      .bind(actor.id)
      .first<{ can_view: number }>())?.can_view === 1;
  const data = await new FoundationService(c.env.DB).dashboard(actor, canViewCustomerMap);
  return c.json(success(data, c.get('requestId')));
});

foundationRoutes.get(
  '/data-quality/foundation',
  requireAuth,
  requireModule('customer_map', 'view'),
  async (c) => {
    const data = await new FoundationService(c.env.DB).quality();
    return c.json(success(data, c.get('requestId')));
  },
);
