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
  const response = await worker.fetch(new Request(`https://localhost${path}`, { ...init, headers }), env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

function cookieFrom(response: Response): string {
  const header = response.headers.get('set-cookie') ?? '';
  const match = header.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ?? '';
}

interface AccountSpec {
  username: string;
  permissions: Array<{ module: string; canView?: number; canEdit?: number; canArchive?: number }>;
}

const ALL_MODULES = [
  'customer_map',
  'research',
  'opportunity',
  'work',
  'contract',
  'asset',
  'service',
  'dashboard',
  'system',
] as const;

async function createAccount(spec: AccountSpec): Promise<string> {
  const created = await call('/api/v1/system/accounts', {
    method: 'POST',
    headers: { Cookie: adminCookieValue },
    body: JSON.stringify({
      username: spec.username,
      displayName: spec.username,
      temporaryPassword: 'LocalDevPassw0rd!',
    }),
  });
  expect(created.status).toBe(201);
  const accountId = ((await created.json()) as { data: { id: number } }).data.id;
  await call(`/api/v1/system/accounts/${accountId}/permissions`, {
    method: 'PUT',
    headers: { Cookie: adminCookieValue },
    body: JSON.stringify({
      rowVersion: 1,
      permissions: ALL_MODULES.map((moduleName) => {
        const override = spec.permissions.find((item) => item.module === moduleName);
        return {
          module: moduleName,
          canView: override?.canView === 1,
          canEdit: override?.canEdit === 1,
          canArchive: override?.canArchive === 1,
        };
      }),
    }),
  });
  const forced = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: spec.username, password: 'LocalDevPassw0rd!' }),
  });
  expect(forced.status).toBe(200);
  const forcedCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(forced)}`;
  const change = await call('/api/v1/auth/change-password', {
    method: 'POST',
    headers: { Cookie: forcedCookie },
    body: JSON.stringify({ currentPassword: 'LocalDevPassw0rd!', newPassword: 'LocalDevPassw0rd!x' }),
  });
  expect(change.status).toBe(200);
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: spec.username, password: 'LocalDevPassw0rd!x' }),
  });
  expect(login.status).toBe(200);
  return `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
}

let adminCookieValue = '';

async function adminCookie(): Promise<string> {
  if (adminCookieValue) {
    return adminCookieValue;
  }
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({ username: 'unify-root', displayName: '管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'unify-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

async function seedBaseEntities(): Promise<{ orgId: number; contactId: number }> {
  const cookie = await adminCookie();
  const org = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ parentId: null, type: 'university', name: `合一测试大学-${Date.now()}-${Math.random()}` }),
  });
  expect(org.status).toBe(201);
  const orgId = ((await org.json()) as { data: { id: number } }).data.id;

  const contact = await call('/api/v1/contacts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      name: `合一老师-${Date.now()}-${Math.random()}`,
      confirmDuplicate: true,
      affiliation: { organizationUnitId: orgId, position: '教授', isPrimary: true, startDate: '2024-01-01' },
    }),
  });
  expect(contact.status).toBe(201);
  const contactId = ((await contact.json()) as { data: { id: number } }).data.id;
  return { orgId, contactId };
}

describe('slice-06 unified sales opportunity', () => {
  it('6A01: creates an opportunity on an empty database without any need link', async () => {
    const base = await seedBaseEntities();
    const cookie = await adminCookie();

    const created = await call('/api/v1/opportunities', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: base.orgId,
        primaryContactId: base.contactId,
        title: '无需求直接建机会',
        sourceLabel: '老客户介绍（自定义）',
        projectName: '合一课题',
        projectCode: 'UNIFY-001',
        fundingSource: '虚构经费来源',
        trackingStatus: undefined,
      }),
    });
    expect(created.status).toBe(201);
    const data = (await created.json()) as {
      data: {
        id: number;
        status: string;
        stage: string;
        primaryContactId: number | null;
        primaryContactName: string | null;
        projectName: string | null;
        projectCode: string | null;
        fundingSource: string | null;
        sourceLabel: string | null;
      };
    };
    expect(data.data.status).toBe('open');
    expect(data.data.stage).toBe('lead');
    expect(data.data.primaryContactId).toBe(base.contactId);
    expect(data.data.primaryContactName).toContain('合一老师');
    expect(data.data.projectName).toBe('合一课题');
    expect(data.data.projectCode).toBe('UNIFY-001');
    expect(data.data.fundingSource).toBe('虚构经费来源');
    expect(data.data.sourceLabel).toBe('老客户介绍（自定义）');

    // Legacy routes are gone.
    for (const path of ['/api/v1/research-projects', '/api/v1/procurement-needs']) {
      const legacy = await call(path, { headers: { Cookie: cookie } });
      expect(legacy.status, path).toBe(404);
    }

    // List search hits organization and contact names too.
    const list = (await (
      await call(`/api/v1/opportunities?q=${encodeURIComponent('合一老师')}`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { data: { items: Array<{ id: number }>; total: number } };
    expect(list.data.items.some((item) => item.id === data.data.id)).toBe(true);
  });

  it('6A02: tracking presets sync status through won/lose constraints without bypassing CHECKs', async () => {
    const base = await seedBaseEntities();
    const cookie = await adminCookie();

    async function createOpp(title: string): Promise<{ id: number; rowVersion: number }> {
      const response = await call('/api/v1/opportunities', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ organizationUnitId: base.orgId, title }),
      });
      expect(response.status).toBe(201);
      return ((await response.json()) as { data: { id: number; rowVersion: number } }).data;
    }

    // 已成交 -> status won + won_date today, lost/hold fields cleared.
    const winCase = await createOpp(`跟进已成交-${Date.now()}`);
    const markWon = await call(`/api/v1/opportunities/${winCase.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ currentBlocker: '已成交', rowVersion: winCase.rowVersion }),
    });
    expect(markWon.status).toBe(200);
    const wonData = (await markWon.json()) as {
      data: { status: string; wonDate: string | null; lostReason: null; holdReason: null; currentBlocker: string | null };
    };
    expect(wonData.data.status).toBe('won');
    expect(wonData.data.wonDate).toBeTruthy();
    expect(wonData.data.lostReason).toBeNull();
    expect(wonData.data.holdReason).toBeNull();
    expect(wonData.data.currentBlocker).toBe('已成交');

    // Changing blocker away from 已成交 on a won opportunity is refused.
    const downgrade = await call(`/api/v1/opportunities/${winCase.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ currentBlocker: '跟进中', rowVersion: wonData.data.rowVersion }),
    });
    expect(downgrade.status).toBe(409);
    expect(((await downgrade.json()) as { error: { code: string } }).error.code).toBe(
      'OPPORTUNITY_STAGE_TRANSITION_INVALID',
    );

    // 丢单 -> status lost + lost_date + default lost_reason=other.
    const loseCase = await createOpp(`跟进丢单-${Date.now()}`);
    const markLost = await call(`/api/v1/opportunities/${loseCase.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ currentBlocker: '丢单', rowVersion: loseCase.rowVersion }),
    });
    expect(markLost.status).toBe(200);
    const lostData = (await markLost.json()) as {
      data: { status: string; lostDate: string | null; lostReason: string | null; wonDate: null };
    };
    expect(lostData.data.status).toBe('lost');
    expect(lostData.data.lostDate).toBeTruthy();
    expect(lostData.data.lostReason).toBe('other');
    expect(lostData.data.wonDate).toBeNull();

    // Custom tracking label stays open and never touches outcome columns.
    const customCase = await createOpp(`自定义状态-${Date.now()}`);
    const markCustom = await call(`/api/v1/opportunities/${customCase.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ currentBlocker: '等领导拍板', rowVersion: customCase.rowVersion }),
    });
    expect(markCustom.status).toBe(200);
    const customData = (await markCustom.json()) as {
      data: { status: string; currentBlocker: string | null; wonDate: null; lostDate: null };
    };
    expect(customData.data.status).toBe('open');
    expect(customData.data.currentBlocker).toBe('等领导拍板');
    expect(customData.data.wonDate).toBeNull();
    expect(customData.data.lostDate).toBeNull();

    // DB-level: every migrated/updated row still satisfies the field-combination CHECK.
    const badCombo = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM opportunity WHERE status='won' AND (won_date IS NULL OR lost_date IS NOT NULL OR hold_reason IS NOT NULL)",
    )
      .first<{ count: number }>();
    expect(badCombo?.count ?? 1).toBe(0);

    // Tracking filter works.
    const filtered = (await (
      await call(`/api/v1/opportunities?trackingStatus=${encodeURIComponent('等领导拍板')}`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { data: { items: Array<{ id: number }> } };
    expect(filtered.data.items.some((item) => item.id === customCase.id)).toBe(true);
  });

  it('6A03: activities and tasks accept opportunityId only and legacy ids are gone', async () => {
    const base = await seedBaseEntities();
    const cookie = await adminCookie();

    const oppResponse = await call('/api/v1/opportunities', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ organizationUnitId: base.orgId, title: `跟进载体-${Date.now()}` }),
    });
    const opp = ((await oppResponse.json()) as { data: { id: number } }).data;

    const activity = await call('/api/v1/activities', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        type: 'note',
        subject: '机会跟踪',
        content: '只挂销售机会的跟进。',
        opportunityId: opp.id,
      }),
    });
    expect(activity.status).toBe(201);
    const activityData = (await activity.json()) as {
      data: { opportunityId: number | null; procurementNeedId?: unknown; researchProjectId?: unknown };
    };
    expect(activityData.data.opportunityId).toBe(opp.id);
    expect(activityData.data.procurementNeedId).toBeUndefined();
    expect(activityData.data.researchProjectId).toBeUndefined();

    const task = await call('/api/v1/tasks', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ title: '机会待办', dueAt: '2026-12-01T09:00:00.000Z', opportunityId: opp.id }),
    });
    expect(task.status).toBe(201);
    const taskData = (await task.json()) as {
      data: { opportunityId: number | null; procurementNeedId?: unknown };
    };
    expect(taskData.data.opportunityId).toBe(opp.id);
    expect(taskData.data.procurementNeedId).toBeUndefined();

    // Activity list filters by opportunity.
    const list = (await (
      await call(`/api/v1/activities?opportunityId=${opp.id}`, { headers: { Cookie: cookie } })
    ).json()) as { data: { total: number } };
    expect(list.data.total).toBeGreaterThanOrEqual(1);
  });

  it('6A04: legacy research permission keeps viewing sales opportunities (module OR)', async () => {
    const base = await seedBaseEntities();
    const viewerCookie = await createAccount({
      username: `legacy-viewer-${Date.now()}`,
      permissions: [{ module: 'research', canView: 1 }],
    });
    const listOk = await call('/api/v1/opportunities?page=1&pageSize=5', {
      headers: { Cookie: viewerCookie },
    });
    expect(listOk.status).toBe(200);

    const editorCookie = await createAccount({
      username: `legacy-editor-${Date.now()}`,
      permissions: [{ module: 'research', canView: 1, canEdit: 1 }],
    });
    const created = await call('/api/v1/opportunities', {
      method: 'POST',
      headers: { Cookie: editorCookie },
      body: JSON.stringify({ organizationUnitId: base.orgId, title: '旧权限新建机会' }),
    });
    expect(created.status).toBe(201);

    // Neither module -> denied.
    const strangerCookie = await createAccount({
      username: `no-access-${Date.now()}`,
      permissions: [{ module: 'work', canView: 1 }],
    });
    const denied = await call('/api/v1/opportunities?page=1&pageSize=5', {
      headers: { Cookie: strangerCookie },
    });
    expect(denied.status).toBe(403);
  });
});
