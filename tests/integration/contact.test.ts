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

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function adminCookie(): Promise<string> {
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({ username: 'root', displayName: '系统管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
  });
  expect(login.status).toBe(200);
  return `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
}

async function createOrg(cookie: string, body: Record<string, unknown>): Promise<{ id: number }> {
  const response = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(201);
  return (await json<{ data: { id: number } }>(response)).data;
}

type Affiliation = {
  id: number;
  organizationUnitId: number;
  isPrimary: boolean;
  startDate: string | null;
  endDate: string | null;
};

type ContactDetail = {
  id: number;
  name: string;
  phone: string | null;
  rowVersion: number;
  archivedAt: string | null;
  ownerAccountId: number | null;
  topicIds?: number[];
  affiliations: Affiliation[];
};

async function createContact(
  cookie: string,
  body: Record<string, unknown>,
): Promise<ContactDetail> {
  const response = await call('/api/v1/contacts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(201);
  return (await json<{ data: ContactDetail }>(response)).data;
}

describe('contacts and affiliations', () => {
  it('E01/E02: multiple affiliations with a single current primary after transfer', async () => {
    const cookie = await adminCookie();
    const university = await createOrg(cookie, { type: 'university', name: '虚构任职大学' });
    const college = await createOrg(cookie, {
      parentId: university.id,
      type: 'college',
      name: '环境学院',
    });
    const group = await createOrg(cookie, {
      parentId: college.id,
      type: 'research_group',
      name: '同位素课题组',
    });

    const created = await createContact(cookie, {
      name: '李示例',
      title: '副教授',
      affiliation: { organizationUnitId: college.id, position: '副院长', startDate: '2020-01-01' },
    });
    expect(created.affiliations).toHaveLength(1);
    expect(created.affiliations[0]?.isPrimary).toBe(true);
    expect(created.affiliations[0]?.endDate).toBeNull();

    const second = await call(`/api/v1/contacts/${created.id}/affiliations`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: group.id,
        position: '兼职导师',
        startDate: '2021-03-01',
        isPrimary: false,
      }),
    });
    expect(second.status).toBe(201);
    const afterSecond = (await json<{ data: ContactDetail }>(second)).data;
    expect(afterSecond.affiliations).toHaveLength(2);
    expect(afterSecond.affiliations.filter((item) => item.isPrimary && !item.endDate)).toHaveLength(1);
    expect(afterSecond.affiliations.find((item) => item.organizationUnitId === college.id)?.isPrimary).toBe(true);

    const oldPrimary = afterSecond.affiliations.find((item) => item.organizationUnitId === college.id);
    const ended = await call(`/api/v1/contacts/${created.id}/affiliations/${oldPrimary?.id}/end`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ endDate: '2024-06-30' }),
    });
    expect(ended.status).toBe(200);

    const moved = await call(`/api/v1/contacts/${created.id}/affiliations`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        organizationUnitId: university.id,
        position: '教授',
        startDate: '2024-07-01',
        isPrimary: true,
      }),
    });
    expect(moved.status).toBe(201);
    const afterMove = (await json<{ data: ContactDetail }>(moved)).data;
    const currentPrimary = afterMove.affiliations.filter((item) => item.isPrimary && !item.endDate);
    expect(currentPrimary).toHaveLength(1);
    expect(currentPrimary[0]?.organizationUnitId).toBe(university.id);
    const historic = afterMove.affiliations.find((item) => item.organizationUnitId === college.id);
    expect(historic?.endDate).toBe('2024-06-30');
    expect(historic?.isPrimary).toBe(false);
    expect(afterMove.affiliations.some((item) => item.organizationUnitId === group.id)).toBe(true);
  });

  it('E03: end date before start date is rejected', async () => {
    const cookie = await adminCookie();
    const org = await createOrg(cookie, { type: 'laboratory', name: '日期校验实验室' });
    const created = await createContact(cookie, {
      name: '日期老师',
      affiliation: { organizationUnitId: org.id, startDate: '2024-05-01' },
    });
    const affiliationId = created.affiliations[0]?.id;
    const response = await call(`/api/v1/contacts/${created.id}/affiliations/${affiliationId}/end`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ endDate: '2024-01-01' }),
    });
    expect(response.status).toBe(422);
    const body = await json<{ error: { code: string } }>(response);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    const unchanged = await call(`/api/v1/contacts/${created.id}`, { headers: { Cookie: cookie } });
    const detail = (await json<{ data: ContactDetail }>(unchanged)).data;
    expect(detail.affiliations[0]?.endDate).toBeNull();
  });

  it('E04: differently formatted phones with the same normalized value require confirmDuplicate', async () => {
    const cookie = await adminCookie();
    const org = await createOrg(cookie, { type: 'university', name: '重复校验大学' });
    await createContact(cookie, {
      name: '王示例',
      phone: '138-0000-1111',
      affiliation: { organizationUnitId: org.id },
    });
    const blocked = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: '王二示例',
        phone: '(138) 0000 1111',
        affiliation: { organizationUnitId: org.id },
      }),
    });
    expect(blocked.status).toBe(422);
    const blockedBody = await json<{ error: { code: string; fields?: { confirmDuplicate?: string } } }>(blocked);
    expect(blockedBody.error.code).toBe('VALIDATION_ERROR');
    expect(blockedBody.error.fields?.confirmDuplicate).toBe('true');

    const confirmed = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: '王二示例',
        phone: '(138) 0000 1111',
        confirmDuplicate: true,
        affiliation: { organizationUnitId: org.id },
      }),
    });
    expect(confirmed.status).toBe(201);
  });

  it('E05: descendant organization filter finds group contacts', async () => {
    const cookie = await adminCookie();
    const university = await createOrg(cookie, { type: 'university', name: '下级搜索大学' });
    const college = await createOrg(cookie, { parentId: university.id, type: 'college', name: '生命学院' });
    const group = await createOrg(cookie, {
      parentId: college.id,
      type: 'research_group',
      name: '通量观测课题组',
    });
    await createContact(cookie, {
      name: '课题组老师',
      affiliation: { organizationUnitId: group.id },
    });

    const withoutDescendants = await call(
      `/api/v1/contacts?organizationUnitId=${university.id}`,
      { headers: { Cookie: cookie } },
    );
    const shallow = (await json<{ data: { items: Array<{ name: string }> } }>(withoutDescendants)).data;
    expect(shallow.items.some((item) => item.name === '课题组老师')).toBe(false);

    const withDescendants = await call(
      `/api/v1/contacts?organizationUnitId=${university.id}&includeDescendants=true`,
      { headers: { Cookie: cookie } },
    );
    const deep = (await json<{ data: { items: Array<{ name: string }> } }>(withDescendants)).data;
    expect(deep.items.some((item) => item.name === '课题组老师')).toBe(true);
  });

  it('E06: accounts without customer_map:view cannot read contact details', async () => {
    const cookie = await adminCookie();
    const org = await createOrg(cookie, { type: 'university', name: '权限隔离大学' });
    const created = await createContact(cookie, {
      name: '保密老师',
      phone: '13900001111',
      email: 'secret.teacher@example.test',
      affiliation: { organizationUnitId: org.id },
    });

    const user = await call('/api/v1/system/accounts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        username: 'contact.viewer.none',
        displayName: '无客户地图',
        temporaryPassword: 'TempPassword12',
        isAdmin: false,
      }),
    });
    expect(user.status).toBe(201);
    const userLogin = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'contact.viewer.none', password: 'TempPassword12' }),
    });
    const userCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(userLogin)}`;
    await call('/api/v1/auth/change-password', {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: JSON.stringify({ currentPassword: 'TempPassword12', newPassword: 'ChangedPass1234' }),
    });

    const list = await call('/api/v1/contacts', { headers: { Cookie: userCookie } });
    expect(list.status).toBe(403);
    const detail = await call(`/api/v1/contacts/${created.id}`, { headers: { Cookie: userCookie } });
    expect(detail.status).toBe(403);
    const detailText = await detail.text();
    expect(detailText).not.toContain('13900001111');
    expect(detailText).not.toContain('secret.teacher@example.test');
  });

  it('E07: archived contacts keep affiliation and topic history', async () => {
    const cookie = await adminCookie();
    const org = await createOrg(cookie, { type: 'university', name: '归档历史大学' });
    const topic = await call('/api/v1/research-topics', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: '稳定同位素' }),
    });
    expect(topic.status).toBe(201);
    const topicId = (await json<{ data: { id: number } }>(topic)).data.id;
    const created = await createContact(cookie, {
      name: '归档老师',
      affiliation: { organizationUnitId: org.id, startDate: '2019-01-01' },
    });
    const topics = await call(`/api/v1/contacts/${created.id}/topics`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ topicIds: [topicId], rowVersion: created.rowVersion }),
    });
    expect(topics.status).toBe(200);
    const withTopics = (await json<{ data: ContactDetail }>(topics)).data;

    const archived = await call(`/api/v1/contacts/${created.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: withTopics.rowVersion }),
    });
    expect(archived.status).toBe(200);
    const afterArchive = (await json<{ data: ContactDetail }>(archived)).data;
    expect(afterArchive.archivedAt).toBeTruthy();
    expect(afterArchive.affiliations).toHaveLength(1);
    expect(afterArchive.topicIds).toEqual([topicId]);

    const hidden = await call('/api/v1/contacts?q=归档老师', { headers: { Cookie: cookie } });
    const hiddenBody = (await json<{ data: { items: Array<{ name: string }> } }>(hidden)).data;
    expect(hiddenBody.items.some((item) => item.name === '归档老师')).toBe(false);

    const shown = await call('/api/v1/contacts?q=归档老师&includeArchived=true', {
      headers: { Cookie: cookie },
    });
    const shownBody = (await json<{ data: { items: Array<{ name: string }> } }>(shown)).data;
    expect(shownBody.items.some((item) => item.name === '归档老师')).toBe(true);

    const affiliationCount = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM contact_affiliation WHERE contact_id = ?',
    )
      .bind(created.id)
      .first<{ count: number }>();
    const topicCount = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM contact_topic WHERE contact_id = ?',
    )
      .bind(created.id)
      .first<{ count: number }>();
    expect(affiliationCount?.count).toBe(1);
    expect(topicCount?.count).toBe(1);
  });

  it('E08: contact merge migrates relations, rejects stale preview, and rolls back on version conflict', async () => {
    const cookie = await adminCookie();
    const orgA = await createOrg(cookie, { type: 'university', name: '合并来源机构' });
    const orgB = await createOrg(cookie, { type: 'university', name: '合并目标机构' });
    const topic = await call('/api/v1/research-topics', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: '涡度相关' }),
    });
    const topicId = (await json<{ data: { id: number } }>(topic)).data.id;

    const source = await createContact(cookie, {
      name: '来源老师',
      affiliation: { organizationUnitId: orgA.id, startDate: '2018-01-01' },
    });
    const sourceTopics = await call(`/api/v1/contacts/${source.id}/topics`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ topicIds: [topicId], rowVersion: source.rowVersion }),
    });
    const sourceReady = (await json<{ data: ContactDetail }>(sourceTopics)).data;
    const target = await createContact(cookie, {
      name: '目标老师',
      affiliation: { organizationUnitId: orgB.id, startDate: '2017-01-01' },
    });
    const targetOwner = target.ownerAccountId;

    const stalePreview = await call(`/api/v1/contacts/${sourceReady.id}/merge-preview?targetId=${target.id}`, {
      headers: { Cookie: cookie },
    });
    const staleBody = (await json<{
      data: { previewHash: string; sourceRowVersion: number; targetRowVersion: number };
    }>(stalePreview)).data;
    const staleMerge = await call(`/api/v1/contacts/${sourceReady.id}/merge`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        targetId: target.id,
        rowVersion: sourceReady.rowVersion,
        targetRowVersion: target.rowVersion,
        previewHash: '0'.repeat(64),
        reason: '错误预览',
      }),
    });
    expect(staleMerge.status).toBe(409);
    const stillSource = await call(`/api/v1/contacts/${sourceReady.id}`, { headers: { Cookie: cookie } });
    expect((await json<{ data: ContactDetail }>(stillSource)).data.archivedAt).toBeNull();

    const versionConflict = await call(`/api/v1/contacts/${sourceReady.id}/merge`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        targetId: target.id,
        rowVersion: sourceReady.rowVersion,
        targetRowVersion: target.rowVersion + 9,
        previewHash: staleBody.previewHash,
        reason: '版本冲突',
      }),
    });
    expect(versionConflict.status).toBe(409);

    const preview = await call(`/api/v1/contacts/${sourceReady.id}/merge-preview?targetId=${target.id}`, {
      headers: { Cookie: cookie },
    });
    const previewBody = (await json<{
      data: {
        previewHash: string;
        sourceRowVersion: number;
        targetRowVersion: number;
        affiliationCount: number;
        topicCount: number;
      };
    }>(preview)).data;
    const merged = await call(`/api/v1/contacts/${sourceReady.id}/merge`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        targetId: target.id,
        rowVersion: previewBody.sourceRowVersion,
        targetRowVersion: previewBody.targetRowVersion,
        previewHash: previewBody.previewHash,
        reason: '重复联系人合并',
      }),
    });
    expect(merged.status).toBe(200);
    const mergedBody = (await json<{ data: ContactDetail }>(merged)).data;
    expect(mergedBody.id).toBe(target.id);
    expect(mergedBody.ownerAccountId).toBe(targetOwner);
    expect(mergedBody.affiliations.some((item) => item.organizationUnitId === orgA.id)).toBe(true);
    expect(mergedBody.affiliations.some((item) => item.organizationUnitId === orgB.id)).toBe(true);
    expect(mergedBody.topicIds).toContain(topicId);
    expect(mergedBody.affiliations.filter((item) => item.isPrimary && !item.endDate)).toHaveLength(1);

    const archivedSource = await call(`/api/v1/contacts/${sourceReady.id}`, { headers: { Cookie: cookie } });
    expect((await json<{ data: ContactDetail }>(archivedSource)).data.archivedAt).toBeTruthy();
    const map = await env.DB.prepare(
      `SELECT entity_type, source_id, target_id FROM entity_merge_map WHERE entity_type = 'contact' AND source_id = ?`,
    )
      .bind(sourceReady.id)
      .first<{ entity_type: string; source_id: number; target_id: number }>();
    expect(map?.target_id).toBe(target.id);
    const audits = await env.DB.prepare(
      `SELECT action, after_json FROM audit_log WHERE action = 'contact.merge' AND entity_id = ?`,
    )
      .bind(target.id)
      .all<{ action: string; after_json: string | null }>();
    expect(audits.results.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits.results)).not.toMatch(/1380000|example\.test|wechat/i);
  });

  it('contacts stats, paged list with total, and org-name search', async () => {
    const cookie = await adminCookie();
    const org = await createOrg(cookie, { type: 'university', name: '统计搜索大学生态学院' });

    const first = await createContact(cookie, {
      name: '统计甲',
      affiliation: { organizationUnitId: org.id, isPrimary: true },
    });
    const second = await createContact(cookie, {
      name: '统计乙',
      phone: '13700009999',
    });
    await createContact(cookie, {
      name: '统计丙',
      email: 'stat-bing@example.test',
    });

    const archived = await call(`/api/v1/contacts/${second.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: second.rowVersion }),
    });
    expect(archived.status).toBe(200);

    const stats = await call('/api/v1/contacts/stats', { headers: { Cookie: cookie } });
    expect(stats.status).toBe(200);
    const statsBody = (await json<{
      data: {
        asOf: string;
        total: { value: number; previousValue: number; deltaPct: number | null };
        active: { value: number; previousValue: number; deltaPct: number | null };
        archived: { value: number; previousValue: number; deltaPct: number | null };
      };
    }>(stats)).data;
    expect(statsBody.total.value).toBeGreaterThanOrEqual(3);
    expect(statsBody.active.value).toBeGreaterThanOrEqual(2);
    expect(statsBody.archived.value).toBeGreaterThanOrEqual(1);
    expect(statsBody.total.previousValue).toBeLessThanOrEqual(statsBody.total.value);
    expect(statsBody.archived.previousValue).toBeLessThan(statsBody.archived.value);

    const paged = await call('/api/v1/contacts?page=2&pageSize=2&q=统计&includeArchived=true', {
      headers: { Cookie: cookie },
    });
    expect(paged.status).toBe(200);
    const pagedBody = (await json<{
      data: {
        items: Array<{ id: number }>;
        page: { mode: string; page: number; pageSize: number; total: number };
      };
    }>(paged)).data;
    expect(pagedBody.page.mode).toBe('paged');
    expect(pagedBody.page.page).toBe(2);
    expect(pagedBody.page.pageSize).toBe(2);
    expect(pagedBody.page.total).toBe(3);
    expect(pagedBody.items).toHaveLength(1);

    const byOrgName = await call('/api/v1/contacts?q=生态学院&includeArchived=true', {
      headers: { Cookie: cookie },
    });
    expect(byOrgName.status).toBe(200);
    const byOrgNameBody = (await json<{ data: { items: Array<{ id: number; name: string }> } }>(byOrgName)).data;
    expect(byOrgNameBody.items.some((item) => item.id === first.id)).toBe(true);

    const cursorCompat = await call('/api/v1/contacts?limit=2', { headers: { Cookie: cookie } });
    expect(cursorCompat.status).toBe(200);
    const cursorBody = (await json<{ data: { page: { nextCursor: string | null; mode?: string } } }>(cursorCompat)).data;
    expect(cursorBody.page.mode).toBeUndefined();
  });
});
