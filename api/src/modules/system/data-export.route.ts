import { Hono } from 'hono';
import { dataExportRequestSchema } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { requestOperationContext } from '../../lib/actor';
import { requireAdmin, requireAuth } from '../../middleware/session';
import { DataExportService } from './data-export.service';

export const dataExportRoutes = new Hono<AppBindings>();
dataExportRoutes.use('/system/data-export/*', requireAuth, requireAdmin);
dataExportRoutes.get('/system/data-export/options', async (c) => {
  const data = await new DataExportService(c.env.DB).options(c.get('account')!);
  c.header('Cache-Control', 'no-store');
  return c.json(success(data, c.get('requestId')));
});
dataExportRoutes.post('/system/data-export/generate', async (c) => {
  const body = await parseJson(c.req.raw, dataExportRequestSchema);
  const account = c.get('account')!;
  const context = await requestOperationContext(c.req.raw, c.env, account.id, c.get('requestId'));
  const data = await new DataExportService(c.env.DB).generate(
    account,
    body.groups,
    context,
    body.masked,
    body.dateRange,
  );
  c.header('Cache-Control', 'no-store');
  return c.json(success(data, c.get('requestId')));
});
