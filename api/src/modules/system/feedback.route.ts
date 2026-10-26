import { Hono, type Context } from 'hono';
import {
  createFeedbackRequestSchema,
  patchFeedbackRequestSchema,
  feedbackListQuerySchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { requireAuth, requireAdmin } from '../../middleware/session';
import { success } from '../../lib/envelope';
import { parseQuery } from '../../lib/parse-query';
import { parseJson } from '../../lib/parse-json';
import { clientIp } from '../../lib/origin';
import { hashIp } from '../../lib/crypto';
import { requireIpPepper } from '../../lib/actor';
import { nowUtc } from '../../lib/constants';
import { AppError } from '../../lib/errors';
import { FeedbackService } from './feedback.service';

export async function feedbackAuditSource(c: Context<AppBindings>) {
  return {
    accountId: c.get('account')!.id,
    createdAt: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await hashIp(clientIp(c.req.raw), requireIpPepper(c.env)),
  };
}
function id(raw: string) {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw)))
    throw new AppError('NOT_FOUND', '找不到这条反馈');
  return Number(raw);
}
export const feedbackRoutes = new Hono<AppBindings>();
feedbackRoutes.use('/system/feedback*', requireAuth, async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  await next();
});
feedbackRoutes.get('/system/feedback', async (c) => {
  const query = parseQuery(feedbackListQuerySchema, c.req.query());
  const data = await new FeedbackService(c.env.DB, c.env.ENVIRONMENT).list(
    c.get('account')!,
    query,
  );
  return c.json(success(data, c.get('requestId')));
});
feedbackRoutes.post('/system/feedback', async (c) => {
  const body = await parseJson(c.req.raw, createFeedbackRequestSchema);
  const data = await new FeedbackService(c.env.DB, c.env.ENVIRONMENT).create(
    c.get('account')!,
    body,
    await feedbackAuditSource(c),
  );
  return c.json(success(data, c.get('requestId')), 201);
});
feedbackRoutes.get('/system/feedback/stats', requireAdmin, async (c) => {
  return c.json(
    success(
      await new FeedbackService(c.env.DB, c.env.ENVIRONMENT).stats(c.get('account')!),
      c.get('requestId'),
    ),
  );
});
feedbackRoutes.get('/system/feedback/:id', async (c) => {
  return c.json(
    success(
      await new FeedbackService(c.env.DB, c.env.ENVIRONMENT).detail(
        c.get('account')!,
        id(c.req.param('id')),
      ),
      c.get('requestId'),
    ),
  );
});
feedbackRoutes.patch('/system/feedback/:id', requireAdmin, async (c) => {
  const body = await parseJson(c.req.raw, patchFeedbackRequestSchema);
  const data = await new FeedbackService(c.env.DB, c.env.ENVIRONMENT).patch(
    c.get('account')!,
    id(c.req.param('id')),
    body,
    await feedbackAuditSource(c),
  );
  return c.json(success(data, c.get('requestId')));
});
