import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../../env';
import { requireAuth, requireModule, requireContractField } from '../../middleware/session';
import { parseQuery } from '../../lib/parse-query';
import { success } from '../../lib/envelope';
import { AppError } from '../../lib/errors';
import { BusinessRisksService, riskKinds } from './business-risks.service';
export const businessRisksRoutes = new Hono<AppBindings>();
businessRisksRoutes.use('/business-risks', requireAuth);
businessRisksRoutes.get(
  '/business-risks',
  async (c, next) => {
    const definition = riskKinds[c.req.query('kind') ?? 'contact_stale'];
    if (!definition || !Object.hasOwn(riskKinds, c.req.query('kind') ?? 'contact_stale'))
      throw new AppError('VALIDATION_ERROR', '未知风险类别');
    await requireModule(definition.module, 'view')(c, async () => {});
    if (c.req.query('kind') === 'contract_large')
      await requireContractField('amount')(c, async () => {});
    await next();
  },
  async (c) => {
    const query = parseQuery(
      z.object({
        kind: z.string().default('contact_stale'),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(20),
      }),
      c.req.query(),
    );
    return c.json(
      success(
        await new BusinessRisksService(c.env.DB).list({ ...query, now: new Date().toISOString() }),
        c.get('requestId'),
      ),
    );
  },
);
