import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const origin = env.APP_ORIGIN;

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Origin') && init.method && init.method !== 'GET') headers.set('Origin', origin);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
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
  return (
    response.headers.get('set-cookie')?.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1] ??
    ''
  );
}

async function adminCookie(): Promise<string> {
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'root',
      displayName: '系统管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'root', password: 'LocalDevPassw0rd!' }),
  });
  expect(login.status).toBe(200);
  return `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
}

describe('archive center', () => {
  it('lists archived records by type and title for administrators', async () => {
    const cookie = await adminCookie();
    const created = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: '归档中心测试大学' }),
    });
    const organization = (await created.json()) as { data: { id: number; rowVersion: number } };
    expect(created.status).toBe(201);
    const archived = await call(`/api/v1/organization-units/${organization.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: organization.data.rowVersion }),
    });
    expect(archived.status).toBe(200);

    const listed = await call('/api/v1/system/archive?type=organization_unit&q=归档中心测试', {
      headers: { Cookie: cookie },
    });
    expect(listed.status).toBe(200);
    const body = (await listed.json()) as {
      data: {
        items: Array<{
          entityType: string;
          entityId: number;
          title: string;
          archivedByName: string | null;
        }>;
      };
    };
    expect(body.data.items).toContainEqual(
      expect.objectContaining({
        entityType: 'organization_unit',
        entityId: organization.data.id,
        title: '归档中心测试大学',
        archivedByName: '系统管理员',
      }),
    );
  });

  it('requires an administrator', async () => {
    expect((await call('/api/v1/system/archive')).status).toBe(401);
  });

  it('loads an exact archived task or activity by id for deep links', async () => {
    const cookie = await adminCookie();
    const stamp = Date.now();
    const taskCreated = await call('/api/v1/tasks', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ title: `归档定向待办-${stamp}`, dueAt: '2026-09-30T08:00:00.000Z' }),
    });
    const task = (await taskCreated.json()) as { data: { id: number; rowVersion: number } };
    await call(`/api/v1/tasks/${task.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: task.data.rowVersion, reason: '定向链接测试' }),
    });

    const activityCreated = await call('/api/v1/activities', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ subject: `归档定向跟进-${stamp}`, content: '定向链接测试' }),
    });
    const activity = (await activityCreated.json()) as { data: { id: number; rowVersion: number } };
    await call(`/api/v1/activities/${activity.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: activity.data.rowVersion, reason: '定向链接测试' }),
    });

    const [taskResponse, activityResponse] = await Promise.all([
      call(`/api/v1/tasks?id=${task.data.id}&archived=true&page=1&pageSize=1`, {
        headers: { Cookie: cookie },
      }),
      call(`/api/v1/activities?id=${activity.data.id}&archived=true&page=1&pageSize=1`, {
        headers: { Cookie: cookie },
      }),
    ]);
    expect(taskResponse.status).toBe(200);
    expect(activityResponse.status).toBe(200);
    const taskBody = (await taskResponse.json()) as { data: { items: Array<{ id: number }> } };
    const activityBody = (await activityResponse.json()) as {
      data: { items: Array<{ id: number }> };
    };
    expect(taskBody.data.items.map((item) => item.id)).toEqual([task.data.id]);
    expect(activityBody.data.items.map((item) => item.id)).toEqual([activity.data.id]);
  });
});
