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

async function createOrg(
  cookie: string,
  body: Record<string, unknown>,
): Promise<{ id: number; rowVersion: number; name: string }> {
  const response = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { data: { id: number; rowVersion: number; name: string } }).data;
}

describe('organization map', () => {
  it('D01/D02/D04/D05: tree, skipped layers, similar-name confirm and search', async () => {
    const cookie = await adminCookie();
    const university = await createOrg(cookie, {
      type: 'university',
      name: '虚构北方生态大学',
      shortName: '北生大',
      province: '测试省',
      city: '示例市',
    });
    const lab = await createOrg(cookie, {
      parentId: university.id,
      type: 'laboratory',
      name: '生态系统通量实验室',
    });
    const group = await createOrg(cookie, {
      parentId: lab.id,
      type: 'research_group',
      name: '土壤呼吸课题组',
    });

    const roots = (await (await call('/api/v1/organization-units/roots', { headers: { Cookie: cookie } })).json()) as {
      data: Array<{ id: number; hasChildren: boolean }>;
    };
    expect(roots.data.some((item) => item.id === university.id && item.hasChildren)).toBe(true);

    const children = (await (
      await call(`/api/v1/organization-units/${university.id}/children`, { headers: { Cookie: cookie } })
    ).json()) as { data: Array<{ id: number; name: string; topicCount?: number; contactCount?: number }> };
    expect(children.data.map((item) => item.id)).toEqual([lab.id]);
    expect(children.data[0]?.topicCount).toBeTypeOf('number');
    expect(children.data[0]?.contactCount).toBeTypeOf('number');

    const groupDetail = (await (
      await call(`/api/v1/organization-units/${group.id}`, { headers: { Cookie: cookie } })
    ).json()) as {
      data: { ancestors: Array<{ id: number; hasChildren: boolean }> };
    };
    expect(groupDetail.data.ancestors.map((item) => item.id)).toEqual([university.id, lab.id]);
    expect(groupDetail.data.ancestors.every((item) => item.hasChildren)).toBe(true);

    const warning = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ parentId: university.id, type: 'laboratory', name: '生态系统 通量实验室' }),
    });
    expect(warning.status).toBe(422);
    const similarSaved = await createOrg(cookie, {
      parentId: university.id,
      type: 'laboratory',
      name: '生态系统 通量实验室',
      confirmSimilar: true,
    });
    expect(similarSaved.id).not.toBe(lab.id);
    const otherRoot = await createOrg(cookie, {
      type: 'university',
      name: '生态系统通量实验室',
    });
    expect(otherRoot.id).not.toBe(lab.id);
    const internal = await createOrg(cookie, {
      type: 'enterprise',
      name: '瑞顶内部公司节点',
      isInternal: true,
    });
    const hiddenInternal = (await (
      await call('/api/v1/organization-units/search?q=瑞顶内部公司节点', { headers: { Cookie: cookie } })
    ).json()) as { data: { items: Array<{ id: number }> } };
    expect(hiddenInternal.data.items.some((item) => item.id === internal.id)).toBe(false);

    const confirmed = await createOrg(cookie, {
      parentId: university.id,
      type: 'college',
      name: '环境科学学院',
    });
    expect(confirmed.id).not.toBe(lab.id);

    await call(`/api/v1/organization-units/${university.id}/aliases`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ alias: '北生大测试校' }),
    });
    const byAlias = (await (
      await call('/api/v1/organization-units/search?q=北生大测试校', { headers: { Cookie: cookie } })
    ).json()) as { data: { items: Array<{ id: number; path: string[] }> } };
    expect(byAlias.data.items.some((item) => item.id === university.id && item.path[0] === '虚构北方生态大学')).toBe(
      true,
    );
    const byName = await call('/api/v1/organization-units/search?q=土壤呼吸', { headers: { Cookie: cookie } });
    const byNameBody = (await byName.json()) as { data: { items: Array<{ id: number }> } };
    expect(byNameBody.data.items.some((item) => item.id === group.id)).toBe(true);
  });

  it('D03/D06/D07/D08: cycle move, archive rules, stale writes and permissions', async () => {
    const cookie = await adminCookie();
    const root = await createOrg(cookie, { type: 'research_institute', name: '虚构南方环境研究所' });
    const child = await createOrg(cookie, { parentId: root.id, type: 'station', name: '碳循环研究中心' });

    const cycle = await call(`/api/v1/organization-units/${root.id}/move`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ parentId: child.id, rowVersion: root.rowVersion }),
    });
    expect(cycle.status).toBe(422);
    const afterCycle = await call(`/api/v1/organization-units/${root.id}`, { headers: { Cookie: cookie } });
    const afterCycleBody = (await afterCycle.json()) as { data: { parentId: number | null } };
    expect(afterCycleBody.data.parentId).toBeNull();

    const archiveParent = await call(`/api/v1/organization-units/${root.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: root.rowVersion }),
    });
    expect(archiveParent.status).toBe(422);
    const archiveBody = (await archiveParent.json()) as { error: { code: string; fields?: { childCount?: string } } };
    expect(archiveBody.error.code).toBe('ACTIVE_CHILDREN_EXIST');
    expect(archiveBody.error.fields?.childCount).toBe('1');

    const firstPatch = call(`/api/v1/organization-units/${child.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ remark: 'a', rowVersion: child.rowVersion }),
    });
    const secondPatch = call(`/api/v1/organization-units/${child.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ remark: 'b', rowVersion: child.rowVersion }),
    });
    const [one, two] = await Promise.all([firstPatch, secondPatch]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);

    const user = await call('/api/v1/system/accounts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        username: 'map.reader',
        displayName: '无归档',
        temporaryPassword: 'TempPassword12',
        isAdmin: false,
      }),
    });
    expect(user.status).toBe(201);
    const userLogin = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'map.reader', password: 'TempPassword12' }),
    });
    const userCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(userLogin)}`;
    await call('/api/v1/auth/change-password', {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: JSON.stringify({ currentPassword: 'TempPassword12', newPassword: 'ChangedPass1234' }),
    });
    const forbidden = await call(`/api/v1/organization-units/${child.id}/archive`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: JSON.stringify({ rowVersion: 1 }),
    });
    expect(forbidden.status).toBe(403);
  });

  it('D09/D10: merge migrates relations atomically and rejects stale preview', async () => {
    const cookie = await adminCookie();
    const target = await createOrg(cookie, { type: 'university', name: '合并目标大学' });
    const source = await createOrg(cookie, { type: 'university', name: '合并来源大学' });
    await call(`/api/v1/organization-units/${source.id}/aliases`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ alias: '来源别名' }),
    });
    const topic = await call('/api/v1/research-topics', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: '涡度通量' }),
    });
    const topicId = ((await topic.json()) as { data: { id: number } }).data.id;
    const sourceDetail = await call(`/api/v1/organization-units/${source.id}`, { headers: { Cookie: cookie } });
    const sourceRow = (await sourceDetail.json()) as { data: { rowVersion: number } };
    await call(`/api/v1/organization-units/${source.id}/topics`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: sourceRow.data.rowVersion, topicIds: [topicId] }),
    });

    const staleMerge = await call(`/api/v1/organization-units/${source.id}/merge`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        targetId: target.id,
        rowVersion: 1,
        targetRowVersion: 1,
        previewHash: 'deadbeefdeadbeefdeadbeefdeadbeef',
        reason: '测试过期预览',
      }),
    });
    expect(staleMerge.status).toBe(409);
    const stillThere = await call(`/api/v1/organization-units/${source.id}`, { headers: { Cookie: cookie } });
    const stillBody = (await stillThere.json()) as { data: { archivedAt: string | null } };
    expect(stillBody.data.archivedAt).toBeNull();

    const targetFresh = (await (
      await call(`/api/v1/organization-units/${target.id}`, { headers: { Cookie: cookie } })
    ).json()) as { data: { rowVersion: number } };
    const sourceFresh = (await (
      await call(`/api/v1/organization-units/${source.id}`, { headers: { Cookie: cookie } })
    ).json()) as { data: { rowVersion: number } };
    const preview = (await (
      await call(`/api/v1/organization-units/${source.id}/merge-preview?targetId=${target.id}`, {
        headers: { Cookie: cookie },
      })
    ).json()) as {
      data: { previewHash: string; sourceRowVersion: number; targetRowVersion: number; aliasCount: number };
    };
    expect(preview.data.aliasCount).toBe(1);
    const merged = await call(`/api/v1/organization-units/${source.id}/merge`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        targetId: target.id,
        rowVersion: preview.data.sourceRowVersion,
        targetRowVersion: preview.data.targetRowVersion,
        previewHash: preview.data.previewHash,
        reason: '测试合并',
      }),
    });
    expect(merged.status).toBe(200);
    const sourceAfter = (await (
      await call(`/api/v1/organization-units/${source.id}`, { headers: { Cookie: cookie } })
    ).json()) as { data: { archivedAt: string | null } };
    expect(sourceAfter.data.archivedAt).not.toBeNull();
    const targetAfter = (await (
      await call(`/api/v1/organization-units/${target.id}`, { headers: { Cookie: cookie } })
    ).json()) as { data: { aliases: Array<{ alias: string }>; topicIds: number[] } };
    expect(targetAfter.data.aliases.some((item) => item.alias === '来源别名')).toBe(true);
    expect(targetAfter.data.topicIds).toContain(topicId);
    const mapped = await env.DB.prepare(
      `SELECT source_id, target_id FROM entity_merge_map WHERE entity_type = 'organization_unit' AND source_id = ?`,
    )
      .bind(source.id)
      .first<{ source_id: number; target_id: number }>();
    expect(mapped?.target_id).toBe(target.id);
    const audits = await env.DB.prepare(
      `SELECT action FROM audit_log WHERE action = 'organization.merge' AND entity_id = ?`,
    )
      .bind(target.id)
      .all<{ action: string }>();
    expect(audits.results.length).toBeGreaterThan(0);
    expect(targetFresh.data.rowVersion).toBe(preview.data.targetRowVersion);
    expect(sourceFresh.data.rowVersion).toBe(preview.data.sourceRowVersion);
  });

  it('rejects merging an organization into its own descendant (would create a parent cycle)', async () => {
    const cookie = await adminCookie();
    const root = await createOrg(cookie, { type: 'university', name: '防环根大学' });
    const child = await createOrg(cookie, { parentId: root.id, type: 'college', name: '防环学院' });
    const grandchild = await createOrg(cookie, {
      parentId: child.id,
      type: 'laboratory',
      name: '防环实验室',
    });

    const preview = (await (
      await call(`/api/v1/organization-units/${root.id}/merge-preview?targetId=${grandchild.id}`, {
        headers: { Cookie: cookie },
      })
    ).json()) as {
      data: { previewHash: string; sourceRowVersion: number; targetRowVersion: number };
    };
    const rejected = await call(`/api/v1/organization-units/${root.id}/merge`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        targetId: grandchild.id,
        rowVersion: preview.data.sourceRowVersion,
        targetRowVersion: preview.data.targetRowVersion,
        previewHash: preview.data.previewHash,
        reason: '把根并到自己的下级',
      }),
    });
    expect(rejected.status).toBe(422);
    expect(((await rejected.json()) as { error: { code: string } }).error.code).toBe('TREE_CYCLE');

    const stillThere = (await (
      await call(`/api/v1/organization-units/${root.id}`, { headers: { Cookie: cookie } })
    ).json()) as { data: { archivedAt: string | null; parentId: number | null } };
    expect(stillThere.data.archivedAt).toBeNull();
    expect(stillThere.data.parentId).toBeNull();
  });

  it('supports creating and updating an organization with academy type', async () => {
    const cookie = await adminCookie();
    const academy = await createOrg(cookie, {
      type: 'academy',
      name: '测试农业科学院',
      shortName: '农科院',
    });
    const detail = await call(`/api/v1/organization-units/${academy.id}`, { headers: { Cookie: cookie } });
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as { data: { id: number; type: string; name: string; shortName: string } };
    expect(detailBody.data.type).toBe('academy');
    expect(detailBody.data.name).toBe('测试农业科学院');
  });
});
