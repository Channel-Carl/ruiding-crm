import { Hono } from 'hono';
import {
  archiveOpportunityRequestSchema,
  changeStageRequestSchema,
  createCompetitorRequestSchema,
  createOpportunityRequestSchema,
  holdOpportunityRequestSchema,
  loseOpportunityRequestSchema,
  opportunityListQuerySchema,
  patchCompetitorRequestSchema,
  patchOpportunityRequestSchema,
  pipelineQuerySchema,
  putOpportunityProductsRequestSchema,
  putStakeholdersRequestSchema,
  reopenOpportunityRequestSchema,
  resumeOpportunityRequestSchema,
  winOpportunityRequestSchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { requireAuth, requireModuleAny } from '../../middleware/session';
import { OpportunityService } from './opportunity.service';

export const opportunityRoutes = new Hono<AppBindings>();
// slice-06 §2.4: legacy `research` permission keeps granting sales opportunity access.
const view = requireModuleAny(['opportunity', 'research'], 'view');
const edit = requireModuleAny(['opportunity', 'research'], 'edit');
const archive = requireModuleAny(['opportunity', 'research'], 'archive');

opportunityRoutes.get('/opportunities', requireAuth, view, async (c) => {
  const query = opportunityListQuerySchema.parse({
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q') || undefined,
    organizationUnitId: c.req.query('organizationUnitId'),
    ownerAccountId: c.req.query('ownerAccountId'),
    stage: c.req.query('stage') || undefined,
    status: c.req.query('status') || undefined,
    trackingStatus: c.req.query('trackingStatus') || undefined,
    source: c.req.query('source') || undefined,
    parameterInfluence: c.req.query('parameterInfluence') || undefined,
    productId: c.req.query('productId'),
    expectedCloseFrom: c.req.query('expectedCloseFrom') || undefined,
    expectedCloseTo: c.req.query('expectedCloseTo') || undefined,
    health: c.req.query('health') || undefined,
    missingNextAction: (c.req.query('missingNextAction') || undefined) as 'true' | 'false' | undefined,
    archived: (c.req.query('archived') || undefined) as 'true' | 'false' | undefined,
  });
  const data = await new OpportunityService(c.env.DB).list({
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    sort: c.req.query('sort') || undefined,
    nowIso: nowUtc(),
  });
  return c.json(success(data, c.get('requestId')));
});

opportunityRoutes.get('/opportunities/stats', requireAuth, view, async (c) => {
  const data = await new OpportunityService(c.env.DB).stats(nowUtc());
  return c.json(success(data, c.get('requestId')));
});

opportunityRoutes.get('/opportunities/pipeline', requireAuth, view, async (c) => {
  const query = pipelineQuerySchema.parse({ perStageLimit: c.req.query('perStageLimit') });
  const data = await new OpportunityService(c.env.DB).pipeline({
    perStageLimit: query.perStageLimit ?? 10,
    nowIso: nowUtc(),
  });
  return c.json(success(data, c.get('requestId')));
});

// slice-06 URL compatibility: resolve legacy procurement-need ids via entity_merge_map.
opportunityRoutes.get('/opportunities/resolve-legacy', requireAuth, view, async (c) => {
  const type = c.req.query('type') ?? '';
  const id = Number(c.req.query('id') ?? 0);
  let opportunityId: number | null = null;
  if (type === 'procurement_need' && Number.isInteger(id) && id > 0) {
    const row = await c.env.DB.prepare(
      "SELECT target_id FROM entity_merge_map WHERE entity_type = 'procurement_need' AND source_id = ?",
    )
      .bind(id)
      .first<{ target_id: number }>();
    opportunityId = row?.target_id ?? null;
  }
  return c.json(success({ opportunityId }, c.get('requestId')));
});

opportunityRoutes.post('/opportunities', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, createOpportunityRequestSchema);
  const created = await new OpportunityService(c.env.DB).create({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

opportunityRoutes.get('/opportunities/:id', requireAuth, view, async (c) => {
  const data = await new OpportunityService(c.env.DB).get(Number(c.req.param('id')), nowUtc());
  return c.json(success(data, c.get('requestId')));
});

opportunityRoutes.patch('/opportunities/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, patchOpportunityRequestSchema);
  const updated = await new OpportunityService(c.env.DB).patch({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.post('/opportunities/:id/change-stage', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, changeStageRequestSchema);
  const updated = await new OpportunityService(c.env.DB).changeStage({
    actor,
    id: Number(c.req.param('id')),
    toStage: body.toStage,
    rowVersion: body.rowVersion,
    reason: body.reason,
    winProbability: body.winProbability,
    probabilityOverrideReason: body.probabilityOverrideReason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.post('/opportunities/:id/hold', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, holdOpportunityRequestSchema);
  const updated = await new OpportunityService(c.env.DB).hold({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    holdReason: body.holdReason,
    resumeDate: body.resumeDate ?? null,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.post('/opportunities/:id/resume', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, resumeOpportunityRequestSchema);
  const updated = await new OpportunityService(c.env.DB).resume({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.post('/opportunities/:id/win', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, winOpportunityRequestSchema);
  const updated = await new OpportunityService(c.env.DB).win({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    wonDate: body.wonDate,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.post('/opportunities/:id/lose', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, loseOpportunityRequestSchema);
  const updated = await new OpportunityService(c.env.DB).lose({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    lostDate: body.lostDate,
    lostReason: body.lostReason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.post('/opportunities/:id/reopen', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, reopenOpportunityRequestSchema);
  const created = await new OpportunityService(c.env.DB).reopen({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    reason: body.reason,
    title: body.title,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

opportunityRoutes.post('/opportunities/:id/archive', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, archiveOpportunityRequestSchema);
  const updated = await new OpportunityService(c.env.DB).archive({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    restore: false,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.post('/opportunities/:id/restore', requireAuth, archive, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, archiveOpportunityRequestSchema);
  const updated = await new OpportunityService(c.env.DB).archive({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    restore: true,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.put('/opportunities/:id/products', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, putOpportunityProductsRequestSchema);
  const updated = await new OpportunityService(c.env.DB).replaceProducts({
    actor,
    id: Number(c.req.param('id')),
    items: body.items,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.put('/opportunities/:id/stakeholders', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, putStakeholdersRequestSchema);
  const updated = await new OpportunityService(c.env.DB).replaceStakeholders({
    actor,
    id: Number(c.req.param('id')),
    items: body.items,
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.post('/opportunities/:id/competitors', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, createCompetitorRequestSchema);
  const updated = await new OpportunityService(c.env.DB).addCompetitor({
    actor,
    id: Number(c.req.param('id')),
    competitorName: body.competitorName,
    productText: body.productText ?? null,
    status: body.status,
    strengths: body.strengths ?? null,
    weaknesses: body.weaknesses ?? null,
    remark: body.remark ?? null,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')), 201);
});

opportunityRoutes.patch('/opportunities/:id/competitors/:competitorId', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, patchCompetitorRequestSchema);
  const updated = await new OpportunityService(c.env.DB).patchCompetitor({
    actor,
    id: Number(c.req.param('id')),
    competitorId: Number(c.req.param('competitorId')),
    competitorName: body.competitorName,
    productText: body.productText,
    status: body.status,
    strengths: body.strengths,
    weaknesses: body.weaknesses,
    remark: body.remark,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.delete('/opportunities/:id/competitors/:competitorId', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const updated = await new OpportunityService(c.env.DB).deleteCompetitor({
    actor,
    id: Number(c.req.param('id')),
    competitorId: Number(c.req.param('competitorId')),
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

opportunityRoutes.get('/opportunities/:id/stage-history', requireAuth, view, async (c) => {
  const data = await new OpportunityService(c.env.DB).stageHistory(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});
