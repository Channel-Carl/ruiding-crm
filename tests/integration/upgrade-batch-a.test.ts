import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { dispatchCronJobs } from '../../api/src/jobs/cron-dispatcher';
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

async function adminCookie(): Promise<string> {
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'batch-a-admin',
      displayName: '批次A管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'batch-a-admin', password: 'LocalDevPassw0rd!' }),
  });
  expect(login.status).toBe(200);
  return `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
}

describe('upgrade backlog batch A (U-05, U-06, U-02 — before U-07)', () => {
  it('U-26: global search includes service cases and tasks', async () => {
    const cookie = await adminCookie();
    const stamp = Date.now();
    const keyword = `全局检索-${stamp}`;
    const orgResponse = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'enterprise', name: `检索机构-${stamp}` }),
    });
    expect(orgResponse.status).toBe(201);
    const orgId = ((await orgResponse.json()) as { data: { id: number } }).data.id;
    const assetResponse = await call('/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        sourceType: 'unknown',
        brand: `检索设备-${stamp}`,
        model: 'S1',
        ownerOrganizationUnitId: orgId,
        installedOrganizationUnitId: orgId,
      }),
    });
    expect(assetResponse.status).toBe(201);
    const assetId = ((await assetResponse.json()) as { data: { id: number } }).data.id;

    const contactResponse = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: '售后必填测试联系人' }),
    });
    expect(contactResponse.status).toBe(201);
    const contactId = ((await contactResponse.json()) as { data: { id: number } }).data.id;
    const serviceResponse = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
        assetId,
        type: 'repair',
        subject: `${keyword}-售后`,
        problemDescription: '全局检索测试',
      }),
    });
    expect(serviceResponse.status).toBe(201);
    const taskResponse = await call('/api/v1/tasks', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ title: `${keyword}-待办`, dueAt: '2026-09-30T08:00:00.000Z' }),
    });
    expect(taskResponse.status).toBe(201);

    const searchResponse = await call(`/api/v1/search?q=${encodeURIComponent(keyword)}`, {
      headers: { Cookie: cookie },
    });
    expect(searchResponse.status).toBe(200);
    const body = (await searchResponse.json()) as {
      data: { items: Array<{ type: string; title: string; href: string }> };
    };
    expect(body.data.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'service_case',
          href: expect.stringMatching(/^\/service-cases\//),
        }),
        expect.objectContaining({ type: 'task', href: expect.stringContaining('taskId=') }),
      ]),
    );
  });

  it('retired modules return 404 for data-quality, pipeline and forecast read APIs', async () => {
    const cookie = await adminCookie();
    const retired = [
      '/api/v1/data-quality/summary',
      '/api/v1/data-quality/issues',
      '/api/v1/data-quality/foundation',
      '/api/v1/dashboard/pipeline',
      '/api/v1/opportunities/pipeline',
      '/api/v1/dashboard/forecast?months=6',
    ];
    for (const path of retired) {
      expect((await call(path, { headers: { Cookie: cookie } })).status).toBe(404);
    }
  });

  it('opportunity_no_next_action cron retires stale alerts and still creates missing-next reminders', async () => {
    const cookie = await adminCookie();
    const me = await call('/api/v1/auth/me', { headers: { Cookie: cookie } });
    const accountId = ((await me.json()) as { data: { id: number } }).data.id;
    const stamp = Date.now();

    const org = (await (
      await call('/api/v1/organization-units', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ type: 'university', name: `批次A机构-${stamp}` }),
      })
    ).json()) as { data: { id: number } };

    const opp = (await (
      await call('/api/v1/opportunities', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          organizationUnitId: org.data.id,
          title: `缺下一步-${stamp}`,
          source: 'outbound',
        }),
      })
    ).json()) as { data: { id: number } };

    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO notification (
         recipient_account_id, type, title, message, entity_type, entity_id,
         dedup_key, remind_at, created_at
       ) VALUES (?, 'opportunity_stale', '历史停滞', '应被退役', 'opportunity', ?, ?, ?, ?)`,
    )
      .bind(accountId, opp.data.id, `opportunity_stale:opportunity:${opp.data.id}:legacy`, now, now)
      .run();

    const scheduledTime = Date.parse('2026-09-08T23:00:00.000Z');
    await dispatchCronJobs(env, scheduledTime);

    const staleOpen = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM notification
       WHERE type = 'opportunity_stale' AND entity_id = ? AND resolved_at IS NULL`,
    )
      .bind(opp.data.id)
      .first<{ count: number }>();
    expect(staleOpen?.count).toBe(0);

    const staleCreatedAfterRun = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM notification
       WHERE type = 'opportunity_stale' AND entity_id = ? AND created_at >= ?`,
    )
      .bind(opp.data.id, now)
      .first<{ count: number }>();
    expect(staleCreatedAfterRun?.count).toBe(1);

    const missingNext = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM notification
       WHERE type = 'opportunity_no_next_action' AND entity_id = ? AND resolved_at IS NULL`,
    )
      .bind(opp.data.id)
      .first<{ count: number }>();
    expect(missingNext?.count).toBe(1);

    const jobRun = await env.DB.prepare(
      `SELECT status FROM job_run
       WHERE job_name = 'opportunity_no_next_action' AND scheduled_for = ?`,
    )
      .bind(new Date(scheduledTime).toISOString())
      .first<{ status: string }>();
    expect(jobRun?.status).toBe('success');
  });
});
