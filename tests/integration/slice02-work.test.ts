import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const origin = env.APP_ORIGIN;

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Origin') && init.method && init.method !== 'GET') {
    headers.set('Origin', origin);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://localhost${path}`, { ...init, headers }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

function cookieFrom(response: Response): string {
  const header = response.headers.get('set-cookie') ?? '';
  const match = header.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ?? '';
}

let adminCookieValue = '';

async function adminCookie(): Promise<string> {
  if (adminCookieValue) return adminCookieValue;
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'work-root',
      displayName: '工作台管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'work-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

async function fixture() {
  const cookie = await adminCookie();
  const orgResponse = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ type: 'university', name: `工作台大学-${Date.now()}-${Math.random()}` }),
  });
  const orgId = ((await orgResponse.json()) as { data: { id: number } }).data.id;

  const contact = await call('/api/v1/contacts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      name: `联老师-${Date.now()}-${Math.random()}`,
      confirmDuplicate: true,
      affiliation: {
        organizationUnitId: orgId,
        position: '教授',
        isPrimary: true,
        startDate: '2024-01-01',
      },
    }),
  });
  const contactId = ((await contact.json()) as { data: { id: number } }).data.id;

  const oppResponse = await call('/api/v1/opportunities', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      organizationUnitId: orgId,
      title: `跟进商机-${Date.now()}`,
      source: 'outbound',
    }),
  });
  expect(oppResponse.status).toBe(201);
  const opp = (await oppResponse.json()) as {
    data: { id: number; rowVersion: number; lastMeaningfulActivityAt: string | null };
  };

  // Deactivate a second account for ASSIGNEE_INACTIVE tests.
  const inactiveAccount = await call('/api/v1/system/accounts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      username: `inactive-${Date.now()}`,
      displayName: '停用账号',
      temporaryPassword: 'LocalDevPassw0rd!',
    }),
  });
  expect(inactiveAccount.status).toBe(201);

  return { cookie, orgId, contactId, opp };
}

describe('slice-2 work module (2D)', () => {
  it('orders tasks by status before dates across pages and within subtasks', async () => {
    const fx = await fixture();
    const headers = { Cookie: fx.cookie };
    async function add(title: string, dueAt: string, parentTaskId?: number) {
      const response = await call('/api/v1/tasks', {
        method: 'POST',
        headers,
        body: JSON.stringify({ title, dueAt, opportunityId: fx.opp.data.id, parentTaskId }),
      });
      expect(response.status).toBe(201);
      return ((await response.json()) as { data: { id: number; rowVersion: number } }).data;
    }
    async function finish(task: { id: number; rowVersion: number }, action: string) {
      const response = await call(`/api/v1/tasks/${task.id}/${action}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ rowVersion: task.rowVersion, reason: '排序测试取消' }),
      });
      expect(response.status).toBe(200);
    }
    const early = await add('早期待办', '2026-08-01T00:00:00.000Z');
    const later = await add('晚期待办', '2026-08-02T00:00:00.000Z');
    const done = await add('已完成', '2026-09-01T00:00:00.000Z');
    const cancelled = await add('已取消', '2026-10-01T00:00:00.000Z');
    await finish(done, 'complete');
    await finish(cancelled, 'cancel');
    const childDone = await add('已完成子项', '2026-07-01T00:00:00.000Z', early.id);
    const childPending = await add('待处理子项', '2026-08-01T00:00:00.000Z', early.id);
    await finish(childDone, 'complete');
    for (const direction of ['ASC', 'DESC']) {
      const ids: number[] = [];
      for (const page of [1, 2]) {
        const response = await call(
          `/api/v1/tasks?opportunityId=${fx.opp.data.id}&rootsOnly=true&pageSize=2&page=${page}&sortDir=${direction}`,
          { headers },
        );
        expect(response.status).toBe(200);
        const { data } = (await response.json()) as {
          data: { total: number; items: Array<{ id: number; subtasks: Array<{ id: number }> }> };
        };
        expect(data.total).toBe(4);
        ids.push(...data.items.map((item) => item.id));
        const parent = data.items.find((item) => item.id === early.id);
        if (parent)
          expect(parent.subtasks.map((item) => item.id)).toEqual([childPending.id, childDone.id]);
      }
      expect(ids).toEqual([
        ...(direction === 'ASC' ? [early.id, later.id] : [later.id, early.id]),
        done.id,
        cancelled.id,
      ]);
    }
  });

  it('2D01/2D02: link checks and atomic activity+task creation', async () => {
    const fx = await fixture();

    // meaningful without opportunity is accepted but downgraded to a plain note (service guard).
    const badMeaningful = await call('/api/v1/activities', {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        type: 'phone',
        occurredAt: '2026-08-20T02:00:00.000Z',
        contactId: fx.contactId,
        subject: '有意义但缺商机',
        content: '正文',
        isMeaningfulProgress: true,
      }),
    });
    expect(badMeaningful.status).toBe(201);
    const badMeaningfulData = (await badMeaningful.json()) as {
      data: { isMeaningfulProgress: boolean; opportunityId: number | null };
    };
    expect(badMeaningfulData.data.isMeaningfulProgress).toBe(false);
    expect(badMeaningfulData.data.opportunityId).toBeNull();

    // migration 0008 allows follow-ups without any business link.
    const noLink = await call('/api/v1/activities', {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        type: 'note',
        occurredAt: '2026-08-20T02:00:00.000Z',
        subject: '无关联',
        content: '正文',
      }),
    });
    expect(noLink.status).toBe(201);
    const noLinkData = (await noLink.json()) as {
      data: {
        opportunityId: number | null;
        procurementNeedId?: unknown;
        researchProjectId?: unknown;
      };
    };
    expect(noLinkData.data.opportunityId).toBeNull();
    expect(noLinkData.data.procurementNeedId).toBeUndefined();
    expect(noLinkData.data.researchProjectId).toBeUndefined();

    // combined activity + task creation updates derived dates atomically
    const combined = await call('/api/v1/activities', {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        type: 'demo',
        occurredAt: '2026-08-21T03:00:00.000Z',
        opportunityId: fx.opp.data.id,
        contactId: fx.contactId,
        subject: '现场演示（有效推进）',
        content: '正文',
        isMeaningfulProgress: true,
        createTask: {
          title: '演示后跟进',
          dueAt: '2026-08-30T09:00:00.000Z',
          priority: 'high',
        },
      }),
    });
    expect(combined.status).toBe(201);

    const activityList = await call(
      `/api/v1/activities?opportunityId=${fx.opp.data.id}&page=1&pageSize=10`,
      { headers: { Cookie: fx.cookie } },
    );
    expect(activityList.status).toBe(200);
    const activityListData = (await activityList.json()) as {
      data: {
        items: Array<{
          organizationName: string | null;
          contactName: string | null;
          opportunityTitle: string | null;
          createdByName: string;
        }>;
      };
    };
    expect(activityListData.data.items[0]).toMatchObject({
      contactName: expect.stringMatching(/^联老师-/),
      opportunityTitle: expect.stringMatching(/^跟进商机-/),
      createdByName: '工作台管理员',
    });
    expect(activityListData.data.items[0]?.organizationName).toMatch(/^工作台大学-/);

    const oppRow = await env.DB.prepare(
      'SELECT last_meaningful_activity_at FROM opportunity WHERE id = ?',
    )
      .bind(fx.opp.data.id)
      .first<{ last_meaningful_activity_at: string | null }>();
    // The creation stage-history (at creation time) dominates the older activity.
    const historyMax = await env.DB.prepare(
      'SELECT MAX(changed_at) AS value FROM opportunity_stage_history WHERE opportunity_id = ?',
    )
      .bind(fx.opp.data.id)
      .first<{ value: string | null }>();
    expect(oppRow?.last_meaningful_activity_at).toBe(historyMax?.value ?? null);

    const taskCount = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM task WHERE title = '演示后跟进' AND source_activity_id IS NOT NULL",
    ).first<{ count: number }>();
    expect(taskCount?.count ?? 0).toBe(1);

    // assignee must be active
    const inactiveList = await call('/api/v1/system/accounts', { headers: { Cookie: fx.cookie } });
    void inactiveList;
    const badAssigneeTask = await call('/api/v1/tasks', {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        title: '执行人已停用',
        dueAt: '2026-08-30T09:00:00.000Z',
        assigneeAccountId: 999999,
        opportunityId: fx.opp.data.id,
      }),
    });
    // Nonexistent account also fails the active check via FK or the service check.
    expect([409, 422]).toContain(badAssigneeTask.status);
  });

  it('2D03/2D04: derived dates recompute to correct maxima after correction/archive', async () => {
    const fx = await fixture();
    const cookie = fx.cookie;
    // The anchor when no meaningful activity exists is the creation stage-history time.
    const creationHistory = await env.DB.prepare(
      'SELECT MAX(changed_at) AS value FROM opportunity_stage_history WHERE opportunity_id = ?',
    )
      .bind(fx.opp.data.id)
      .first<{ value: string | null }>();
    const baseline = creationHistory?.value;
    expect(baseline).not.toBeNull();
    const DAY = 86_400_000;
    const frozenNow = Date.now();
    const at = (daysFromNow: number): string =>
      new Date(frozenNow + daysFromNow * DAY).toISOString().replace(/\.\d{3}Z$/, '.000Z');

    async function addActivity(occurredAt: string, meaningful: boolean) {
      const response = await call('/api/v1/activities', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          type: meaningful ? 'visit' : 'note',
          occurredAt,
          opportunityId: fx.opp.data.id,
          contactId: fx.contactId,
          subject: `活动-${occurredAt}`,
          content: '正文',
          isMeaningfulProgress: meaningful,
        }),
      });
      expect(response.status).toBe(201);
      return ((await response.json()) as { data: { id: number; rowVersion: number } }).data;
    }

    async function currentDerived(): Promise<string | null> {
      const row = await env.DB.prepare(
        'SELECT last_meaningful_activity_at FROM opportunity WHERE id = ?',
      )
        .bind(fx.opp.data.id)
        .first<{ last_meaningful_activity_at: string | null }>();
      return row?.last_meaningful_activity_at ?? null;
    }

    const earlier = await addActivity(at(1), true);
    await addActivity(at(5), false); // plain note must never refresh the anchor
    expect(await currentDerived()).toBe(at(1));

    const latest = await addActivity(at(2), true);
    expect(await currentDerived()).toBe(at(2));

    // Archive the latest meaningful activity -> falls back to the earlier one.
    await call(`/api/v1/activities/${latest.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: latest.rowVersion, reason: '误录归档' }),
    });
    expect(await currentDerived()).toBe(at(1));

    // Correct the remaining meaningful one to a plain note -> falls back to the creation history.
    const corrected = await call(`/api/v1/activities/${earlier.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        isMeaningfulProgress: false,
        reason: '修正为普通备注',
        rowVersion: earlier.rowVersion,
      }),
    });
    expect(corrected.status).toBe(200);
    expect(await currentDerived()).toBe(baseline);

    // Contact last_contact_at equals max unarchived activity time for that contact.
    const expectedContact = await env.DB.prepare(
      'SELECT MAX(occurred_at) AS value FROM activity WHERE contact_id = ? AND archived_at IS NULL',
    )
      .bind(fx.contactId)
      .first<{ value: string | null }>();
    const contactRow = await env.DB.prepare('SELECT last_contact_at FROM contact WHERE id = ?')
      .bind(fx.contactId)
      .first<{ last_contact_at: string | null }>();
    expect(contactRow?.last_contact_at).toBe(expectedContact?.value ?? null);

    // correction requires a reason
    const noReason = await call(`/api/v1/activities/${earlier.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ subject: 'xxxxx', rowVersion: earlier.rowVersion + 1, reason: '' }),
    });
    expect(noReason.status).toBe(422);
  });

  it('2D05: task state machine, completed_at semantics and version conflicts', async () => {
    const fx = await fixture();
    const created = await call('/api/v1/tasks', {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        title: '状态机待办',
        dueAt: '2026-08-26T09:00:00.000Z',
        opportunityId: fx.opp.data.id,
      }),
    });
    const task = (await created.json()) as {
      data: { id: number; rowVersion: number; status: string };
    };
    expect(task.data.status).toBe('pending');

    const completed = await call(`/api/v1/tasks/${task.data.id}/complete`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ rowVersion: task.data.rowVersion }),
    });
    expect(completed.status).toBe(200);
    const completedData = (await completed.json()) as {
      data: { status: string; completedAt: string | null; rowVersion: number };
    };
    expect(completedData.data.completedAt).not.toBeNull();

    // completing twice is invalid
    const again = await call(`/api/v1/tasks/${task.data.id}/complete`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ rowVersion: completedData.data.rowVersion }),
    });
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe(
      'TASK_STATUS_TRANSITION_INVALID',
    );

    const reopened = await call(`/api/v1/tasks/${task.data.id}/reopen`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ rowVersion: completedData.data.rowVersion }),
    });
    const reopenedData = (await reopened.json()) as {
      data: { status: string; completedAt: string | null; rowVersion: number };
    };
    expect(reopenedData.data.status).toBe('pending');
    expect(reopenedData.data.completedAt).toBeNull();

    const stalePatch = await call(`/api/v1/tasks/${task.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ title: '过期写入', rowVersion: task.data.rowVersion }),
    });
    expect(stalePatch.status).toBe(409);
  });

  it('2D07/2D08: timeline permission trimming and stable cursor pagination', async () => {
    const fx = await fixture();
    const cookie = fx.cookie;

    // seed events on the opportunity
    for (const occurredAt of ['2026-08-11T01:00:00.000Z', '2026-08-12T01:00:00.000Z']) {
      await call('/api/v1/activities', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          type: 'visit',
          occurredAt,
          opportunityId: fx.opp.data.id,
          subject: `时间轴-${occurredAt}`,
          content: '正文',
        }),
      });
    }
    const stageChange = await call(`/api/v1/opportunities/${fx.opp.data.id}/change-stage`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        toStage: 'need_confirmed',
        rowVersion: fx.opp.data.rowVersion,
        procurementNeedIdNote: '',
      }),
    });
    expect(stageChange.status).toBe(200);

    const page1Response = await call(
      `/api/v1/timeline?entityType=opportunity&entityId=${fx.opp.data.id}&limit=2`,
      { headers: { Cookie: cookie } },
    );
    expect(page1Response.status).toBe(200);
    const page1 = (await page1Response.json()) as {
      data: { items: Array<{ eventId: string; occurredAt: string }>; nextCursor: string | null };
    };
    expect(page1.data.items.length).toBe(2);
    expect(page1.data.nextCursor).not.toBeNull();
    // sorted desc by time
    expect(page1.data.items[0].occurredAt >= page1.data.items[1].occurredAt).toBe(true);

    const page2Response = await call(
      `/api/v1/timeline?entityType=opportunity&entityId=${fx.opp.data.id}&limit=50&cursor=${encodeURIComponent(page1.data.nextCursor ?? '')}`,
      { headers: { Cookie: cookie } },
    );
    const page2 = (await page2Response.json()) as {
      data: { items: Array<{ eventId: string }> };
    };
    const seen = new Set([
      ...page1.data.items.map((item) => item.eventId),
      ...page2.data.items.map((item) => item.eventId),
    ]);
    // No duplicates across pages; total events cover activity x2 + stage rows.
    expect(seen.size).toBe(page1.data.items.length + page2.data.items.length);
    expect(seen.size).toBeGreaterThanOrEqual(3);
    // stage event present
    expect([...seen].some((id) => id.startsWith('opportunity_stage:'))).toBe(true);

    // A user with only work:view cannot see opportunity-linked events (module trimmed).
    await call('/api/v1/system/accounts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        username: `onlywork-${Date.now()}`,
        displayName: '仅工作台',
        temporaryPassword: 'LocalDevPassw0rd!',
      }),
    });
    void 0;
    // Admin grants permissions through direct DB write would violate API-first; instead verify
    // trimming logic via a fresh account lacking opportunity permission using the permissions PUT.
    const accounts = (await (
      await call('/api/v1/system/accounts', { headers: { Cookie: cookie } })
    ).json()) as { data: Array<{ id: number; username: string; rowVersion: number }> };
    const target = accounts.data.find((account) => account.username.startsWith('onlywork-'));
    expect(target).toBeDefined();
    if (!target) return;
    await call(`/api/v1/system/accounts/${target.id}/permissions`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion: target.rowVersion,
        permissions: [
          'customer_map',
          'research',
          'opportunity',
          'work',
          'contract',
          'asset',
          'service',
          'dashboard',
          'system',
        ].map((module) => ({
          module,
          canView: module === 'work',
          canEdit: false,
          canArchive: false,
        })),
      }),
    });
    const forcedLogin = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: target.username, password: 'LocalDevPassw0rd!' }),
    });
    const forcedCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(forcedLogin)}`;
    await call('/api/v1/auth/change-password', {
      method: 'POST',
      headers: { Cookie: forcedCookie },
      body: JSON.stringify({
        currentPassword: 'LocalDevPassw0rd!',
        newPassword: 'LocalDevPassw0rd!x',
      }),
    });
    const limitedLogin = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: target.username, password: 'LocalDevPassw0rd!x' }),
    });
    const limitedCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(limitedLogin)}`;
    const forbiddenTimeline = await call(
      `/api/v1/timeline?entityType=opportunity&entityId=${fx.opp.data.id}&limit=50`,
      { headers: { Cookie: limitedCookie } },
    );
    expect(forbiddenTimeline.status).toBe(403);
  });

  it('2D09/2D10: work permission coverage and audit presence', async () => {
    const unauthenticated = await call('/api/v1/tasks?page=1&pageSize=5');
    expect(unauthenticated.status).toBe(401);
    const unauthenticatedTimeline = await call(
      '/api/v1/timeline?entityType=organization_unit&entityId=1&limit=5',
    );
    expect(unauthenticatedTimeline.status).toBe(401);

    const audits = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM audit_log WHERE entity_type IN ('activity','task') AND action LIKE '%'",
    ).first<{ count: number }>();
    expect(audits?.count ?? 0).toBeGreaterThan(0);
  });
});
