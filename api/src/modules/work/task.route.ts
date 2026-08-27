import { Hono } from 'hono';
import {
  archiveTaskRequestSchema,
  cancelTaskRequestSchema,
  completeTaskRequestSchema,
  createTaskRequestSchema,
  patchTaskRequestSchema,
  reopenTaskRequestSchema,
  restoreTaskRequestSchema,
  taskListQuerySchema,
} from '@ruiding/shared';
import type { AppBindings } from '../../env';
import { success } from '../../lib/envelope';
import { parseJson } from '../../lib/parse-json';
import { nowUtc } from '../../lib/constants';
import { loadActor, requestIpHash } from '../../lib/actor';
import { requireAuth, requireModule } from '../../middleware/session';
import { TaskService } from './task.service';

export const taskRoutes = new Hono<AppBindings>();
const view = requireModule('work', 'view');
const edit = requireModule('work', 'edit');
const archivePerm = requireModule('work', 'archive');

function shanghaiDayBounds(nowIso: string): { startUtc: string; endUtc: string } {
  const OFFSET = 8 * 60 * 60 * 1000;
  const localDay = Math.floor((Date.parse(nowIso) + OFFSET) / 86_400_000);
  const startMs = localDay * 86_400_000 - OFFSET;
  return {
    startUtc: new Date(startMs).toISOString(),
    endUtc: new Date(startMs + 86_400_000).toISOString(),
  };
}

function baseInput(c: { req: { query: (key: string) => string | undefined } }) {
  return {
    page: c.req.query('page'),
    pageSize: c.req.query('pageSize'),
    q: c.req.query('q'),
    assigneeAccountId: c.req.query('assigneeAccountId'),
    mine: (c.req.query('mine') || undefined) as 'true' | 'false' | undefined,
    status: c.req.query('status') || undefined,
    priority: c.req.query('priority') || undefined,
    dueFrom: c.req.query('dueFrom') || undefined,
    dueTo: c.req.query('dueTo') || undefined,
    overdue: (c.req.query('overdue') || undefined) as 'true' | 'false' | undefined,
    today: (c.req.query('today') || undefined) as 'true' | 'false' | undefined,
    organizationUnitId: c.req.query('organizationUnitId'),
    contactId: c.req.query('contactId'),
    opportunityId: c.req.query('opportunityId'),
    serviceCaseId: c.req.query('serviceCaseId'),
    parentTaskId: c.req.query('parentTaskId'),
    rootsOnly: (c.req.query('rootsOnly') || undefined) as 'true' | 'false' | undefined,
    archived: (c.req.query('archived') || undefined) as 'true' | 'false' | undefined,
  };
}

taskRoutes.get('/tasks/stats', requireAuth, view, async (c) => {
  const data = await new TaskService(c.env.DB).stats(nowUtc());
  return c.json(success(data, c.get('requestId')));
});

taskRoutes.get('/tasks', requireAuth, view, async (c) => {
  const query = taskListQuerySchema.parse(baseInput(c));
  const nowIso = nowUtc();
  const bounds = shanghaiDayBounds(nowIso);
  const data = await new TaskService(c.env.DB).listTasks({
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    mineAccountId: query.mine === true ? c.get('account')?.id : undefined,
    sortDirection: c.req.query('sortDir') === 'ASC' ? 'ASC' : 'DESC',
    nowIso,
    shanghaiDayStartUtc: bounds.startUtc,
    shanghaiDayEndUtc: bounds.endUtc,
  });
  return c.json(success(data, c.get('requestId')));
});

taskRoutes.post('/tasks', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, createTaskRequestSchema);
  const created = await new TaskService(c.env.DB).createTask({
    actor,
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(created, c.get('requestId')), 201);
});

taskRoutes.get('/tasks/:id', requireAuth, view, async (c) => {
  const data = await new TaskService(c.env.DB).getTask(Number(c.req.param('id')));
  return c.json(success(data, c.get('requestId')));
});

taskRoutes.patch('/tasks/:id', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, patchTaskRequestSchema);
  const updated = await new TaskService(c.env.DB).patchTask({
    actor,
    id: Number(c.req.param('id')),
    ...body,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

taskRoutes.post('/tasks/:id/complete', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, completeTaskRequestSchema);
  const updated = await new TaskService(c.env.DB).complete({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

taskRoutes.post('/tasks/:id/cancel', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, cancelTaskRequestSchema);
  const updated = await new TaskService(c.env.DB).cancel({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    reason: body.reason,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

taskRoutes.post('/tasks/:id/reopen', requireAuth, edit, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, reopenTaskRequestSchema);
  const updated = await new TaskService(c.env.DB).reopen({
    actor,
    id: Number(c.req.param('id')),
    rowVersion: body.rowVersion,
    dueAt: body.dueAt,
    now: nowUtc(),
    requestId: c.get('requestId'),
    ipHash: await requestIpHash(c.req.raw, c.env),
  });
  return c.json(success(updated, c.get('requestId')));
});

taskRoutes.post('/tasks/:id/archive', requireAuth, archivePerm, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, archiveTaskRequestSchema);
  const updated = await new TaskService(c.env.DB).archive({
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

taskRoutes.post('/tasks/:id/restore', requireAuth, archivePerm, async (c) => {
  const actor = await loadActor(c.env.DB, c.get('account')?.id);
  const body = await parseJson(c.req.raw, restoreTaskRequestSchema);
  const updated = await new TaskService(c.env.DB).archive({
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
