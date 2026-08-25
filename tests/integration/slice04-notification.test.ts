import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { JOB_NAMES } from '@ruiding/shared';
import { describe, expect, it } from 'vitest';
import { dispatchCronJobs } from '../../api/src/jobs/cron-dispatcher';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { shanghaiToday } from '../../api/src/lib/payment-status';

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

let adminCookieValue = '';
let otherCookieValue = '';

async function adminCookie(): Promise<string> {
  if (adminCookieValue) return adminCookieValue;
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({ username: 'notify-root', displayName: '通知管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'notify-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

async function otherUserCookie(): Promise<string> {
  if (otherCookieValue) return otherCookieValue;
  const cookie = await adminCookie();
  const created = await call('/api/v1/system/accounts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      username: 'notify-other',
      displayName: '其他用户',
      temporaryPassword: 'TempPassword12',
      isAdmin: false,
    }),
  });
  expect(created.status).toBe(201);
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'notify-other', password: 'TempPassword12' }),
  });
  otherCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  await call('/api/v1/auth/change-password', {
    method: 'POST',
    headers: { Cookie: otherCookieValue },
    body: JSON.stringify({ currentPassword: 'TempPassword12', newPassword: 'ChangedPass1234' }),
  });
  return otherCookieValue;
}

function addDays(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

async function seedExpiringAsset(accountId: number, referenceIso: string): Promise<number> {
  const cookie = await adminCookie();
  const stamp = `${Date.now()}-${Math.random()}`;
  const orgResponse = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ type: 'university', name: `通知大学-${stamp}` }),
  });
  const orgId = ((await orgResponse.json()) as { data: { id: number } }).data.id;
  const today = shanghaiToday(referenceIso);
  const warrantyUntil = addDays(today, 10);

  const assetResponse = await call('/api/v1/assets', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      sourceType: 'unknown',
      brand: `NotifyBrand-${stamp}`,
      model: 'N1',
      ownerOrganizationUnitId: orgId,
      installedOrganizationUnitId: orgId,
      warrantyStartDate: addDays(today, -300),
      warrantyUntil,
      lifecycleStatus: 'active',
    }),
  });
  expect(assetResponse.status).toBe(201);
  const assetBody = (await assetResponse.json()) as { data: { id: number; rowVersion: number } };
  const patched = await call(`/api/v1/assets/${assetBody.data.id}`, {
    method: 'PATCH',
    headers: { Cookie: cookie },
    body: JSON.stringify({ serviceOwnerAccountId: accountId, rowVersion: assetBody.data.rowVersion }),
  });
  expect(patched.status).toBe(200);
  return assetBody.data.id;
}

describe('slice-4 notification module', () => {
  it('4D05: list own notifications, unread count, read/read-all/unread, deny others', async () => {
    const cookie = await adminCookie();
    const other = await otherUserCookie();
    const me = await call('/api/v1/auth/me', { headers: { Cookie: cookie } });
    const accountId = ((await me.json()) as { data: { id: number } }).data.id;

    const now = new Date().toISOString();
    const insert = await env.DB
      .prepare(
        `INSERT INTO notification (
           recipient_account_id, type, title, message, entity_type, entity_id, dedup_key, remind_at, created_at
         ) VALUES (?, 'task_due', '待办提醒', '有一条待办', 'task', 1, ?, ?, ?)`,
      )
      .bind(accountId, `manual:${Date.now()}`, now, now)
      .run();
    const notificationId = Number(insert.meta.last_row_id);

    const unread = await call('/api/v1/notifications/unread-count', { headers: { Cookie: cookie } });
    expect(unread.status).toBe(200);
    expect(((await unread.json()) as { data: { count: number } }).data.count).toBeGreaterThan(0);

    const list = await call('/api/v1/notifications?unreadOnly=true', { headers: { Cookie: cookie } });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { data: { items: Array<{ id: number }> } };
    expect(listBody.data.items.some((item) => item.id === notificationId)).toBe(true);

    const read = await call(`/api/v1/notifications/${notificationId}/read`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(read.status).toBe(200);
    expect(((await read.json()) as { data: { readAt: string | null } }).data.readAt).not.toBeNull();

    const unreadAgain = await call(`/api/v1/notifications/${notificationId}/unread`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(unreadAgain.status).toBe(200);
    expect(((await unreadAgain.json()) as { data: { readAt: string | null } }).data.readAt).toBeNull();

    const readAll = await call('/api/v1/notifications/read-all', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(readAll.status).toBe(200);
    expect(((await readAll.json()) as { data: { updated: number } }).data.updated).toBeGreaterThan(0);

    const denied = await call(`/api/v1/notifications/${notificationId}/read`, {
      method: 'POST',
      headers: { Cookie: other },
    });
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as { error: { code: string } }).error.code).toBe('NOTIFICATION_ACCESS_DENIED');

    const otherList = await call('/api/v1/notifications', { headers: { Cookie: other } });
    const otherBody = (await otherList.json()) as { data: { items: Array<{ id: number }> } };
    expect(otherBody.data.items.some((item) => item.id === notificationId)).toBe(false);
  });

  it('4D02/4D04: cron job_run idempotency and notification dedup on second run', async () => {
    const cookie = await adminCookie();
    const me = await call('/api/v1/auth/me', { headers: { Cookie: cookie } });
    const accountId = ((await me.json()) as { data: { id: number } }).data.id;
    const scheduledTime = Date.parse('2026-08-24T23:00:00.000Z');
    const scheduledFor = new Date(scheduledTime).toISOString();
    const assetId = await seedExpiringAsset(accountId, scheduledFor);

    await dispatchCronJobs(env, scheduledTime);
    await dispatchCronJobs(env, scheduledTime);

    for (const jobName of JOB_NAMES) {
      const row = await env.DB
        .prepare('SELECT COUNT(*) AS count FROM job_run WHERE job_name = ? AND scheduled_for = ?')
        .bind(jobName, scheduledFor)
        .first<{ count: number }>();
      expect(row?.count).toBe(1);
    }

    const notifications = await env.DB
      .prepare(
        `SELECT COUNT(*) AS count FROM notification
         WHERE recipient_account_id = ? AND type = 'warranty_expiry' AND entity_type = 'asset' AND entity_id = ?`,
      )
      .bind(accountId, assetId)
      .first<{ count: number }>();
    expect(notifications?.count).toBe(1);
  });
});
