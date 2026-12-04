import { Hono } from 'hono';
import { z } from 'zod';
import { acquisitionUploadSchema, ACQUISITION_UPLOAD_MAX_BYTES } from '@ruiding/shared';
import type { AppBindings } from '../../env';
import {
  requireAuth,
  requireAdmin,
  requireModuleAny,
  hasModulePermission,
} from '../../middleware/session';
import { parseJson } from '../../lib/parse-json';
import { parseQuery } from '../../lib/parse-query';
import { success } from '../../lib/envelope';
import { AppError } from '../../lib/errors';
import { feedbackAuditSource } from '../system/feedback.route';
import { InventoryAgingService } from '../inventory/inventory-aging.service';
import { AcquisitionService } from './acquisition.service';
import { createAcquisitionMcpCredential } from './mcp-access';

export const acquisitionRoutes = new Hono<AppBindings>();
acquisitionRoutes.use(
  '/acquisition/*',
  requireAuth,
  requireModuleAny(['opportunity', 'research'], 'view'),
  async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    await next();
  },
);
acquisitionRoutes.get('/acquisition/overview', async (c) =>
  c.json(success(await new AcquisitionService(c.env).overview(), c.get('requestId'))),
);
acquisitionRoutes.get('/acquisition/candidates', async (c) => {
  const q = parseQuery(
    z.object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
      runId: z.coerce.number().int().positive().optional(),
    }),
    c.req.query(),
  );
  return c.json(
    success(
      await new AcquisitionService(c.env).repo.list(q.page, q.pageSize, q.runId),
      c.get('requestId'),
    ),
  );
});
acquisitionRoutes.get('/acquisition/candidates/:id', async (c) => {
  const id = z.coerce.number().int().positive().parse(c.req.param('id'));
  const service = new AcquisitionService(c.env),
    row = await service.repo.byId(id);
  if (!row) throw new AppError('NOT_FOUND', '找不到此研究候选');
  const siblings = await service.repo.related(id);
  const payload = JSON.parse(row.payloadJson);
  const canSeeOrganizations = await hasModulePermission(
    c.env.DB,
    c.get('account'),
    'customer_map',
    'view',
  );
  const knownOrganizations = canSeeOrganizations
    ? (
        await c.env.DB.prepare(
          'SELECT id,name FROM organization_unit WHERE name=? AND archived_at IS NULL LIMIT 10',
        )
          .bind(payload.buyer)
          .all<{ id: number; name: string }>()
      ).results
    : [];
  return c.json(
    success(
      {
        id,
        payload,
        knownOrganizations,
        history: await service.repo.history(id),
        related: siblings.map((r) => ({ id: r.id, payload: JSON.parse(r.payloadJson) })),
      },
      c.get('requestId'),
    ),
  );
});
acquisitionRoutes.put(
  '/acquisition/candidates/:id/watch',
  requireModuleAny(['opportunity', 'research'], 'edit'),
  async (c) => {
    const id = z.coerce.number().int().positive().parse(c.req.param('id'));
    const { watched } = await parseJson(c.req.raw, z.strictObject({ watched: z.boolean() }));
    return c.json(
      success(
        await new AcquisitionService(c.env).setWatched(id, watched, await feedbackAuditSource(c)),
        c.get('requestId'),
      ),
    );
  },
);
acquisitionRoutes.get('/acquisition/runs/:id', async (c) => {
  const id = z.coerce.number().int().positive().parse(c.req.param('id')),
    service = new AcquisitionService(c.env);
  return c.json(success(await service.runDetail(id), c.get('requestId')));
});
acquisitionRoutes.get('/acquisition/research-pack', requireAdmin, async (c) => {
  return c.json(success(await new AcquisitionService(c.env).researchPack(), c.get('requestId')));
});
acquisitionRoutes.get('/acquisition/inventory-focus', requireAdmin, async (c) => {
  const { asOfDate, items } = await new InventoryAgingService(c.env.DB).targets();
  return c.json(
    success(
      {
        asOfDate,
        items: items.map((item) => ({
          productId: item.productId,
          brand: item.brand,
          model: item.model,
          specification: item.specification,
          availableQuantity: item.availableQuantity,
          agedAvailableQuantity: item.agedAvailableQuantity,
          hasUnallocatedDemand: (item.unallocatedDemandQuantity ?? 0) > 0,
        })),
      },
      c.get('requestId'),
    ),
  );
});
acquisitionRoutes.post('/acquisition/uploads', requireAdmin, async (c) => {
  const body = await parseJson(c.req.raw, acquisitionUploadSchema, ACQUISITION_UPLOAD_MAX_BYTES);
  return c.json(
    success(
      await new AcquisitionService(c.env).upload(body, await feedbackAuditSource(c)),
      c.get('requestId'),
    ),
    200,
  );
});
acquisitionRoutes.post('/acquisition/uploads/check', requireAdmin, async (c) => {
  const body = await parseJson(c.req.raw, acquisitionUploadSchema, ACQUISITION_UPLOAD_MAX_BYTES);
  return c.json(success(await new AcquisitionService(c.env).checkUpload(body), c.get('requestId')));
});
acquisitionRoutes.get('/acquisition/uploads/:requestId', requireAdmin, async (c) => {
  const requestId = z.uuid().parse(c.req.param('requestId'));
  const receipt = await new AcquisitionService(c.env).uploadReceipt(requestId);
  if (!receipt)
    throw new AppError('NOT_FOUND', '未查到这轮研究的保存回执，请保留原文件及编号后重试');
  return c.json(success(receipt, c.get('requestId')));
});
acquisitionRoutes.post('/acquisition/mcp-credentials', requireAdmin, async (c) => {
  await parseJson(c.req.raw, z.strictObject({ confirm: z.literal(true) }));
  return c.json(
    success(
      await createAcquisitionMcpCredential(c.env, c.get('account')!, await feedbackAuditSource(c)),
      c.get('requestId'),
    ),
  );
});
