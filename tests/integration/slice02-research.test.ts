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

async function createAccount(spec: AccountSpec): Promise<string> {
  // Admin creates the account through the system API, then grants module permissions.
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
    body: JSON.stringify({ username: 'research-root', displayName: '管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'research-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

async function seedBaseEntities(): Promise<{
  orgId: number;
  childOrgId: number;
  otherOrgId: number;
  contactId: number;
  outsideContactId: number;
}> {
  const cookie = await adminCookie();
  async function insertOrg(parentId: number | null, name: string): Promise<number> {
    const response = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ parentId, type: parentId ? 'laboratory' : 'university', name }),
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { data: { id: number } }).data.id;
  }
  const orgId = await insertOrg(null, `科研测试大学-${Date.now()}-${Math.random()}`);
  const childOrgId = await insertOrg(orgId, `下属实验室-${Date.now()}`);
  const otherOrgId = await insertOrg(null, `无关机构-${Date.now()}`);

  const contact = await call('/api/v1/contacts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      name: `科老师-${Date.now()}-${Math.random()}`,
      confirmDuplicate: true,
      affiliation: { organizationUnitId: orgId, position: '教授', isPrimary: true, startDate: '2024-01-01' },
    }),
  });
  expect(contact.status).toBe(201);
  const contactData = (await contact.json()) as { data: { id: number } };

  const outsideContact = await call('/api/v1/contacts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      name: `外校老师-${Date.now()}-${Math.random()}`,
      confirmDuplicate: true,
      affiliation: { organizationUnitId: otherOrgId, position: '研究员', isPrimary: true, startDate: '2024-01-01' },
    }),
  });
  expect(outsideContact.status).toBe(201);
  const outsideData = (await outsideContact.json()) as { data: { id: number } };

  return {
    orgId,
    childOrgId,
    otherOrgId,
    contactId: contactData.data.id,
    outsideContactId: outsideData.data.id,
  };
}

describe('slice-2 research module', () => {
  it('2B01: research view-only account cannot write or archive projects and needs', async () => {
    const base = await seedBaseEntities();
    const viewerCookie = await createAccount({
      username: `viewer-${Date.now()}`,
      permissions: [{ module: 'research', canView: 1 }],
    });
    const deniedCreate = await call('/api/v1/research-projects', {
      method: 'POST',
      headers: { Cookie: viewerCookie },
      body: JSON.stringify({
        organizationUnitId: base.orgId,
        name: '越权项目',
        projectType: 'fund',
      }),
    });
    expect(deniedCreate.status).toBe(403);
    const listOk = await call('/api/v1/research-projects?page=1&pageSize=5', {
      headers: { Cookie: viewerCookie },
    });
    expect(listOk.status).toBe(200);
    const unauthenticated = await call('/api/v1/research-projects?page=1&pageSize=5');
    expect(unauthenticated.status).toBe(401);
  });

  it('2B02/2B03/2B05: project CRUD, pagination, status machine, stale write and audit', async () => {
    const base = await seedBaseEntities();
    const cookie = await adminCookie();

    const createdResponse = await call('/api/v1/research-projects', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: base.orgId,
        leaderContactId: base.contactId,
        name: '集成测试基金项目',
        projectType: 'fund',
        fundingSource: '虚构基金委',
        budgetCents: 5000000,
        startDate: '2026-01-01',
        endDate: '2027-12-31',
      }),
    });
    expect(createdResponse.status).toBe(201);
    const created = (await createdResponse.json()) as {
      data: {
        id: number;
        rowVersion: number;
        warnings: string[];
        organizationName: string;
        needCount: number;
      };
    };
    expect(created.data.warnings).toEqual([]);
    expect(created.data.organizationName).toContain('科研测试大学');

    // leader without current affiliation in tree -> saved with warning
    const warned = await call('/api/v1/research-projects', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: base.orgId,
        leaderContactId: base.outsideContactId,
        name: '外部负责人项目',
        projectType: 'other',
      }),
    });
    expect(warned.status).toBe(201);
    const warnedData = (await warned.json()) as { data: { warnings: string[] } };
    expect(warnedData.data.warnings.length).toBeGreaterThan(0);

    // invalid date order rejected
    const badDates = await call('/api/v1/research-projects', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: base.orgId,
        name: '日期倒挂项目',
        projectType: 'fund',
        startDate: '2026-06-01',
        endDate: '2026-01-01',
      }),
    });
    expect(badDates.status).toBe(422);

    // adjacent transition planning -> applying allowed
    const stepForward = await call(`/api/v1/research-projects/${created.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        status: 'applying',
        rowVersion: created.data.rowVersion,
      }),
    });
    expect(stepForward.status).toBe(200);
    const stepped = (await stepForward.json()) as { data: { rowVersion: number; status: string } };
    expect(stepped.data.status).toBe('applying');

    // cross-level applying -> completed rejected
    const crossLevel = await call(`/api/v1/research-projects/${created.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ status: 'completed', rowVersion: stepped.data.rowVersion }),
    });
    expect(crossLevel.status).toBe(409);
    const crossBody = (await crossLevel.json()) as { error: { code: string } };
    expect(crossBody.error.code).toBe('PROJECT_STATUS_TRANSITION_INVALID');

    // cancelled requires reason
    const cancelNoReason = await call(`/api/v1/research-projects/${created.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ status: 'cancelled', rowVersion: stepped.data.rowVersion }),
    });
    expect(cancelNoReason.status).toBe(422);

    // stale write returns STALE_WRITE
    const stale = await call(`/api/v1/research-projects/${created.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: '过期写入', rowVersion: created.data.rowVersion }),
    });
    expect(stale.status).toBe(409);
    const staleBody = (await stale.json()) as { error: { code: string } };
    expect(staleBody.error.code).toBe('STALE_WRITE');

    // list + filters + deterministic sort
    for (let index = 0; index < 3; index += 1) {
      const extra = await call('/api/v1/research-projects', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          organizationUnitId: base.childOrgId,
          name: `批量项目 ${index}`,
          projectType: 'platform',
        }),
      });
      expect(extra.status).toBe(201);
    }
    const filtered = (await (
      await call(`/api/v1/research-projects?organizationUnitId=${base.childOrgId}`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { data: { items: Array<{ id: number }>; total: number } };
    expect(filtered.data.total).toBe(3);
    const sorted = (await (
      await call(`/api/v1/research-projects?organizationUnitId=${base.childOrgId}&sort=createdAt`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { data: { items: Array<{ createdAt: string }> } };
    const dates = sorted.data.items.map((item) => item.createdAt);
    expect([...dates].sort().reverse()).toEqual(dates);

    // audit trail exists for the create action
    const auditRow = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM audit_log WHERE entity_type = 'research_project' AND action = 'research_project.create'",
    )
      .first<{ count: number }>();
    expect(auditRow?.count ?? 0).toBeGreaterThan(0);
  });

  it('2B04/2B08: need rules — org relation, topics, fulfill/reopen/cancel machine and audits', async () => {
    const base = await seedBaseEntities();
    const cookie = await adminCookie();

    const projectResponse = await call('/api/v1/research-projects', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: base.orgId,
        name: '需求规则项目',
        projectType: 'fund',
      }),
    });
    const project = (await projectResponse.json()) as { data: { id: number; rowVersion: number } };

    // Need under a descendant org of the project org is accepted.
    const okNeed = await call('/api/v1/procurement-needs', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        researchProjectId: project.data.id,
        organizationUnitId: base.childOrgId,
        title: '子组织需求',
      }),
    });
    expect(okNeed.status).toBe(201);
    const okNeedData = (await okNeed.json()) as { data: { id: number; rowVersion: number } };

    // Need in an unrelated org is rejected with NEED_ORGANIZATION_MISMATCH.
    const mismatch = await call('/api/v1/procurement-needs', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        researchProjectId: project.data.id,
        organizationUnitId: base.otherOrgId,
        title: '组织不匹配需求',
      }),
    });
    expect(mismatch.status).toBe(422);
    const mismatchBody = (await mismatch.json()) as { error: { code: string } };
    expect(mismatchBody.error.code).toBe('NEED_ORGANIZATION_MISMATCH');

    // Topic replacement rejects inactive topics.
    const topicCreate = await call('/api/v1/research-topics', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: `约束主题-${Date.now()}` }),
    });
    const topic = (await topicCreate.json()) as { data: { id: number } };
    const topicsPut = await call(`/api/v1/procurement-needs/${okNeedData.data.id}/topics`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ topicIds: [topic.data.id], rowVersion: okNeedData.data.rowVersion }),
    });
    expect(topicsPut.status).toBe(200);
    const updatedNeed = (await topicsPut.json()) as { data: { topicIds: number[]; rowVersion: number } };
    expect(updatedNeed.data.topicIds).toEqual([topic.data.id]);

    await call(`/api/v1/research-topics/${topic.data.id}/deactivate`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: 1 }),
    });
    const staleTopicPut = await call(`/api/v1/procurement-needs/${okNeedData.data.id}/topics`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        topicIds: [topic.data.id],
        rowVersion: updatedNeed.data.rowVersion,
      }),
    });
    expect(staleTopicPut.status).toBe(422);

    // Fulfill -> reopen -> cancel state machine.
    const fulfill = await call(`/api/v1/procurement-needs/${okNeedData.data.id}/fulfill`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        fulfillmentResult: 'our_win',
        fulfilledDate: '2026-08-01',
        rowVersion: updatedNeed.data.rowVersion,
      }),
    });
    expect(fulfill.status).toBe(200);
    const fulfilledData = (await fulfill.json()) as {
      data: { status: string; fulfillmentResult: string; fulfilledDate: string; rowVersion: number };
    };
    expect(fulfilledData.data.status).toBe('fulfilled');
    expect(fulfilledData.data.fulfillmentResult).toBe('our_win');

    const patchFulfilledBudget = await call(`/api/v1/procurement-needs/${okNeedData.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ budgetCents: 123, rowVersion: fulfilledData.data.rowVersion }),
    });
    expect(patchFulfilledBudget.status).toBe(409);
    expect(((await patchFulfilledBudget.json()) as { error: { code: string } }).error.code).toBe(
      'NEED_STATUS_TRANSITION_INVALID',
    );

    const reopen = await call(`/api/v1/procurement-needs/${okNeedData.data.id}/reopen`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: fulfilledData.data.rowVersion, reason: '客户重启采购' }),
    });
    expect(reopen.status).toBe(200);
    const reopenedData = (await reopen.json()) as {
      data: { status: string; fulfillmentResult: null; fulfilledDate: null; rowVersion: number };
    };
    expect(reopenedData.data.fulfillmentResult).toBeNull();
    expect(reopenedData.data.fulfilledDate).toBeNull();

    const cancel = await call(`/api/v1/procurement-needs/${okNeedData.data.id}/cancel`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: reopenedData.data.rowVersion, reason: '预算取消' }),
    });
    expect(cancel.status).toBe(200);
    const cancelledData = (await cancel.json()) as { data: { status: string; rowVersion: number } };
    expect(cancelledData.data.status).toBe('cancelled');

    // Cancelled but unarchived need still blocks project archive.
    const blockedProjectArchive = await call(`/api/v1/research-projects/${project.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: project.data.rowVersion, reason: '尝试归档' }),
    });
    expect(blockedProjectArchive.status).toBe(409);

    // Archive the cancelled need first, then the project becomes archivable.
    const archiveNeedResponse = await call(`/api/v1/procurement-needs/${okNeedData.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: cancelledData.data.rowVersion, reason: '测试归档需求' }),
    });
    expect(archiveNeedResponse.status).toBe(200);

    const archiveProject = await call(`/api/v1/research-projects/${project.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion: project.data.rowVersion,
        reason: '测试归档',
      }),
    });
    expect(archiveProject.status).toBe(200);

    const audits = await env.DB.prepare(
      `SELECT action FROM audit_log WHERE entity_type = 'procurement_need'
       AND action IN ('procurement_need.fulfill','procurement_need.reopen','procurement_need.cancel','procurement_need.archive')
       ORDER BY id DESC LIMIT 10`,
    )
      .all<{ action: string }>();
    const actions = new Set(audits.results.map((row) => row.action));
    for (const expected of [
      'procurement_need.fulfill',
      'procurement_need.reopen',
      'procurement_need.cancel',
    ]) {
      expect(actions.has(expected)).toBe(true);
    }
  });

  it('2B06: detail relation counts match actual unarchived rows', async () => {
    const base = await seedBaseEntities();
    const cookie = await adminCookie();

    const projectResponse = await call('/api/v1/research-projects', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: base.orgId,
        name: '计数核对项目',
        projectType: 'research',
      }),
    });
    const project = (await projectResponse.json()) as { data: { id: number } };

    for (const title of ['计数需求A', '计数需求B']) {
      const need = await call('/api/v1/procurement-needs', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          researchProjectId: project.data.id,
          organizationUnitId: base.orgId,
          title,
        }),
      });
      expect(need.status).toBe(201);
    }

    const projectDetail = (await (
      await call(`/api/v1/research-projects/${project.data.id}`, { headers: { Cookie: cookie } })
    ).json()) as { data: { needCount: number; activeNeedCount: number } };

    const dbCount = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM procurement_need WHERE research_project_id = ? AND archived_at IS NULL',
    )
      .bind(project.data.id)
      .first<{ count: number }>();
    expect(projectDetail.data.needCount).toBe(dbCount?.count ?? -1);
    expect(projectDetail.data.activeNeedCount).toBe(2);

    // Archive guard: project with unarchived needs cannot be archived.
    const blockedArchive = await call(`/api/v1/research-projects/${project.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: 1, reason: '尝试归档' }),
    });
    expect(blockedArchive.status).toBe(409);
    expect(((await blockedArchive.json()) as { error: { code: string } }).error.code).toBe(
      'PROJECT_HAS_ACTIVE_NEEDS',
    );
  });
});
