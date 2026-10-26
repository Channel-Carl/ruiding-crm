import { Hono } from 'hono';
import { releasePageQuerySchema, releaseReadRequestSchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { requireAuth } from '../../middleware/session';
import { success } from '../../lib/envelope';
import { parseQuery } from '../../lib/parse-query';
import { parseJson } from '../../lib/parse-json';
import { ReleaseNotesService } from './release-notes.service';
import { feedbackAuditSource } from './feedback.route';

export const releaseNotesRoutes = new Hono<AppBindings>();
releaseNotesRoutes.use('/system/releases*', requireAuth, async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  await next();
});
for (const [path, pending] of [
  ['/system/releases', false],
  ['/system/releases/pending', true],
] as const) {
  releaseNotesRoutes.get(path, async (c) => {
    const query = parseQuery(releasePageQuerySchema, c.req.query());
    return c.json(
      success(
        await new ReleaseNotesService(c.env.DB).list(c.get('account')!, query, pending),
        c.get('requestId'),
      ),
    );
  });
}
releaseNotesRoutes.post('/system/releases/read', async (c) => {
  const body = await parseJson(c.req.raw, releaseReadRequestSchema);
  return c.json(
    success(
      await new ReleaseNotesService(c.env.DB).mark(
        c.get('account')!,
        body.releaseIds,
        await feedbackAuditSource(c),
      ),
      c.get('requestId'),
    ),
  );
});
