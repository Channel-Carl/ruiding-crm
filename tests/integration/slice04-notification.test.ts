import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { JOB_NAMES } from '@ruiding/shared';
import { describe, expect, it } from 'vitest';
import { dispatchCronJobs } from '../../api/src/jobs/cron-dispatcher';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { shanghaiToday } from '../../api/src/lib/payment-status';
import { NotificationService } from '../../api/src/modules/notification/notification.service';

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
let otherCookieValue = '';

async function adminCookie(): Promise<string> {
  if (adminCookieValue) return adminCookieValue;
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'notify-root',
      displayName: '通知管理员',
      password: 'LocalDevPassw0rd!',
    }),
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
    body: JSON.stringify({
      serviceOwnerAccountId: accountId,
      rowVersion: assetBody.data.rowVersion,
    }),
  });
  expect(patched.status).toBe(200);
  return assetBody.data.id;
}

async function seedShippedContract(input: {
  accountId: number;
  contractNo: string;
  shipmentDates: string[];
  amountCents?: number;
  receivedCents?: number;
}): Promise<{ contractId: number; installmentId: number }> {
  const now = new Date().toISOString();
  const amountCents = input.amountCents ?? 100_000;
  const contractInsert = await env.DB.prepare(
    `INSERT INTO contract (
       contract_no, title, status, sign_date, amount_cents, actual_amount_cents,
       owner_account_id, created_by_account_id, created_at, updated_at
     ) VALUES (?, ?, 'performing', '2030-01-01', ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      input.contractNo,
      `发货回款测试-${input.contractNo}`,
      amountCents,
      amountCents,
      input.accountId,
      input.accountId,
      now,
      now,
    )
    .run();
  const contractId = Number(contractInsert.meta.last_row_id);
  const installmentInsert = await env.DB.prepare(
    `INSERT INTO payment_installment (
       contract_id, seq_no, name, due_date, amount_cents, created_at, updated_at
     ) VALUES (?, 1, '合同到款', '2030-01-01', ?, ?, ?)`,
  )
    .bind(contractId, amountCents, now, now)
    .run();
  const installmentId = Number(installmentInsert.meta.last_row_id);

  for (const shippedAt of input.shipmentDates) {
    await env.DB.prepare(
      `INSERT INTO delivery_order (
         delivery_no, contract_id, status, shipped_date, row_version, created_at, updated_at
       ) VALUES (?, ?, 'shipped', ?, 1, ?, ?)`,
    )
      .bind(`DO-${contractId}-${shippedAt}`, contractId, shippedAt, now, now)
      .run();
  }

  if ((input.receivedCents ?? 0) > 0) {
    await env.DB.prepare(
      `INSERT INTO payment_receipt (
         payment_installment_id, received_date, amount_cents, method,
         created_by_account_id, created_at
       ) VALUES (?, '2030-01-02', ?, 'bank_transfer', ?, ?)`,
    )
      .bind(installmentId, input.receivedCents, input.accountId, now)
      .run();
  }
  return { contractId, installmentId };
}

/**
 * U-05 待补资料模块删除后，逾期口径改由本测试直接验证：
 * 最近一次有效发货满 90 天且累计有效实收仍小于合同金额。
 * 有效实收口径与 cron 一致：排除已作废、冲正原笔与已被有效冲正的到款。
 */
async function isContractOverdue(contractId: number, today: string): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT c.amount_cents AS amountCents,
      (SELECT MAX(d.shipped_date) FROM delivery_order d
        WHERE d.contract_id = c.id AND d.archived_at IS NULL
          AND d.shipped_date IS NOT NULL AND d.status IN ('shipped', 'delivered')) AS latestShipment,
      COALESCE((
        SELECT SUM(r.amount_cents) FROM payment_receipt r
        JOIN payment_installment receipt_installment ON receipt_installment.id = r.payment_installment_id
        WHERE receipt_installment.contract_id = c.id AND r.voided_at IS NULL
          AND r.reversal_of_receipt_id IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM payment_receipt rev
            WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
          )
      ), 0) AS receivedCents
     FROM contract c WHERE c.id = ?`,
  )
    .bind(contractId)
    .first<{ amountCents: number; latestShipment: string | null; receivedCents: number }>();
  if (!row || !row.latestShipment) return false;
  return row.latestShipment <= addDays(today, -90) && row.receivedCents < row.amountCents;
}

describe('slice-4 notification module', () => {
  it('4D05: list own notifications, unread count, read/read-all/unread, deny others', async () => {
    const cookie = await adminCookie();
    const other = await otherUserCookie();
    const me = await call('/api/v1/auth/me', { headers: { Cookie: cookie } });
    const accountId = ((await me.json()) as { data: { id: number } }).data.id;

    const now = new Date().toISOString();
    const insert = await env.DB.prepare(
      `INSERT INTO notification (
           recipient_account_id, type, title, message, entity_type, entity_id, dedup_key, remind_at, created_at
         ) VALUES (?, 'task_due', '待办提醒', '有一条待办', 'task', 1, ?, ?, ?)`,
    )
      .bind(accountId, `manual:${Date.now()}`, now, now)
      .run();
    const notificationId = Number(insert.meta.last_row_id);

    const unread = await call('/api/v1/notifications/unread-count', {
      headers: { Cookie: cookie },
    });
    expect(unread.status).toBe(200);
    expect(((await unread.json()) as { data: { count: number } }).data.count).toBeGreaterThan(0);

    const list = await call('/api/v1/notifications?unreadOnly=true', {
      headers: { Cookie: cookie },
    });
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
    expect(
      ((await unreadAgain.json()) as { data: { readAt: string | null } }).data.readAt,
    ).toBeNull();

    const readAll = await call('/api/v1/notifications/read-all', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(readAll.status).toBe(200);
    expect(((await readAll.json()) as { data: { updated: number } }).data.updated).toBeGreaterThan(
      0,
    );

    const denied = await call(`/api/v1/notifications/${notificationId}/read`, {
      method: 'POST',
      headers: { Cookie: other },
    });
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as { error: { code: string } }).error.code).toBe(
      'NOTIFICATION_ACCESS_DENIED',
    );

    const otherList = await call('/api/v1/notifications', { headers: { Cookie: other } });
    const otherBody = (await otherList.json()) as { data: { items: Array<{ id: number }> } };
    expect(otherBody.data.items.some((item) => item.id === notificationId)).toBe(false);
  });

  it('hides and rejects task notifications when a service user lacks work view permission', async () => {
    const cookie = await otherUserCookie();
    const me = await call('/api/v1/auth/me', { headers: { Cookie: cookie } });
    const accountId = ((await me.json()) as { data: { id: number } }).data.id;
    const now = new Date().toISOString();
    const stamp = `${Date.now()}-${Math.random()}`;

    await env.DB.prepare(
      `INSERT INTO account_permission (
         account_id, module, can_view, can_edit, can_archive,
         updated_by_account_id, updated_at
       ) VALUES (?, 'service', 1, 0, 0, ?, ?)
       ON CONFLICT(account_id, module) DO UPDATE SET
         can_view = 1,
         updated_by_account_id = excluded.updated_by_account_id,
         updated_at = excluded.updated_at`,
    )
      .bind(accountId, accountId, now)
      .run();
    await env.DB.prepare(
      `UPDATE account_permission SET can_view = 0
       WHERE account_id = ? AND module = 'work'`,
    )
      .bind(accountId)
      .run();

    const historical = await env.DB.prepare(
      `INSERT INTO notification (
         recipient_account_id, type, title, message, entity_type, entity_id,
         dedup_key, remind_at, created_at
       ) VALUES (?, 'task_due', '待办到期提醒', '不应泄漏的待办内容', 'task', 1, ?, ?, ?)`,
    )
      .bind(accountId, `historical-task:${stamp}`, now, now)
      .run();
    const historicalId = Number(historical.meta.last_row_id);

    const hiddenList = await call('/api/v1/notifications', { headers: { Cookie: cookie } });
    expect(hiddenList.status).toBe(200);
    const hiddenBody = (await hiddenList.json()) as {
      data: { items: Array<{ id: number }>; total: number };
    };
    expect(hiddenBody.data.items.some((item) => item.id === historicalId)).toBe(false);
    expect(hiddenBody.data.total).toBe(0);

    const hiddenUnread = await call('/api/v1/notifications/unread-count', {
      headers: { Cookie: cookie },
    });
    expect(hiddenUnread.status).toBe(200);
    expect(((await hiddenUnread.json()) as { data: { count: number } }).data.count).toBe(0);

    const hiddenReadAll = await call('/api/v1/notifications/read-all', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(hiddenReadAll.status).toBe(200);
    expect(((await hiddenReadAll.json()) as { data: { updated: number } }).data.updated).toBe(0);
    const historicalAfterReadAll = await env.DB.prepare(
      'SELECT read_at FROM notification WHERE id = ?',
    )
      .bind(historicalId)
      .first<{ read_at: string | null }>();
    expect(historicalAfterReadAll?.read_at).toBeNull();

    const deniedRead = await call(`/api/v1/notifications/${historicalId}/read`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(deniedRead.status).toBe(403);
    expect(((await deniedRead.json()) as { error: { code: string } }).error.code).toBe(
      'NOTIFICATION_ACCESS_DENIED',
    );

    const notifications = new NotificationService(env.DB, {
      accountId: null,
      requestId: crypto.randomUUID(),
      ipHash: null,
      createdAt: new Date().toISOString(),
    });
    const createdWithoutWorkPermission = await notifications.createIfAbsent({
      recipientAccountId: accountId,
      type: 'task_due',
      title: '待办到期提醒',
      message: '无工作台权限时不应生成',
      entityType: 'task',
      entityId: 2,
      dedupKey: `new-task-denied:${stamp}`,
      remindAt: now,
      now,
    });
    expect(createdWithoutWorkPermission).toBe(false);

    await env.DB.prepare(
      `INSERT INTO account_permission (
         account_id, module, can_view, can_edit, can_archive,
         updated_by_account_id, updated_at
       ) VALUES (?, 'work', 1, 0, 0, ?, ?)
       ON CONFLICT(account_id, module) DO UPDATE SET
         can_view = 1,
         updated_by_account_id = excluded.updated_by_account_id,
         updated_at = excluded.updated_at`,
    )
      .bind(accountId, accountId, now)
      .run();

    const visibleList = await call('/api/v1/notifications', { headers: { Cookie: cookie } });
    expect(visibleList.status).toBe(200);
    const visibleBody = (await visibleList.json()) as {
      data: { items: Array<{ id: number }> };
    };
    expect(visibleBody.data.items.some((item) => item.id === historicalId)).toBe(true);

    const createdWithWorkPermission = await notifications.createIfAbsent({
      recipientAccountId: accountId,
      type: 'task_due',
      title: '待办到期提醒',
      message: '有工作台权限时正常生成',
      entityType: 'task',
      entityId: 2,
      dedupKey: `new-task-allowed:${stamp}`,
      remindAt: now,
      now,
    });
    expect(createdWithWorkPermission).toBe(true);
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
      const row = await env.DB.prepare(
        'SELECT COUNT(*) AS count FROM job_run WHERE job_name = ? AND scheduled_for = ?',
      )
        .bind(jobName, scheduledFor)
        .first<{ count: number }>();
      expect(row?.count).toBe(1);
    }

    const notifications = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM notification
         WHERE recipient_account_id = ? AND type = 'warranty_expiry' AND entity_type = 'asset' AND entity_id = ?`,
    )
      .bind(accountId, assetId)
      .first<{ count: number }>();
    expect(notifications?.count).toBe(1);
  });

  it('defines payment overdue as 90 days after the latest shipment with contract balance outstanding', async () => {
    const cookie = await adminCookie();
    const me = await call('/api/v1/auth/me', { headers: { Cookie: cookie } });
    const accountId = ((await me.json()) as { data: { id: number } }).data.id;
    const scheduledTime = Date.parse('2030-06-01T23:00:00.000Z');
    const scheduledFor = new Date(scheduledTime).toISOString();
    const today = shanghaiToday(scheduledFor);
    const stamp = String(Date.now()).slice(-6);
    const contractNo = (sequence: number) => `RD${stamp}${String(sequence).padStart(3, '0')}`;

    const noShipment = await seedShippedContract({
      accountId,
      contractNo: contractNo(1),
      shipmentDates: [],
    });
    const recentShipment = await seedShippedContract({
      accountId,
      contractNo: contractNo(2),
      shipmentDates: [addDays(today, -89)],
    });
    const splitShipment = await seedShippedContract({
      accountId,
      contractNo: contractNo(3),
      shipmentDates: [addDays(today, -120), addDays(today, -20)],
    });
    const partial = await seedShippedContract({
      accountId,
      contractNo: contractNo(4),
      shipmentDates: [addDays(today, -90)],
      receivedCents: 40_000,
    });
    const paid = await seedShippedContract({
      accountId,
      contractNo: contractNo(5),
      shipmentDates: [addDays(today, -120)],
      receivedCents: 100_000,
    });

    const legacyInsert = await env.DB.prepare(
      `INSERT INTO notification (
         recipient_account_id, type, title, message, entity_type, entity_id,
         dedup_key, remind_at, created_at
       ) VALUES (?, 'payment_overdue', '旧回款提醒', '旧期次规则', 'payment_installment', ?, ?, ?, ?)`,
    )
      .bind(
        accountId,
        partial.installmentId,
        `payment_overdue:installment:${partial.installmentId}:due:2030-01-01`,
        scheduledFor,
        scheduledFor,
      )
      .run();
    const legacyNotificationId = Number(legacyInsert.meta.last_row_id);

    await dispatchCronJobs(env, scheduledTime);

    for (const contract of [noShipment, recentShipment, splitShipment, paid]) {
      const row = await env.DB.prepare(
        `SELECT COUNT(*) AS count FROM notification
         WHERE recipient_account_id = ? AND type = 'payment_overdue'
           AND dedup_key LIKE ?`,
      )
        .bind(accountId, `payment_overdue:contract:${contract.contractId}:%`)
        .first<{ count: number }>();
      expect(row?.count).toBe(0);
    }

    const latestShipment = addDays(today, -90);
    const created = await env.DB.prepare(
      `SELECT message, entity_id, resolved_at FROM notification
       WHERE recipient_account_id = ? AND type = 'payment_overdue' AND dedup_key = ?`,
    )
      .bind(accountId, `payment_overdue:contract:${partial.contractId}:shipment:${latestShipment}`)
      .first<{ message: string; entity_id: number; resolved_at: string | null }>();
    expect(created?.entity_id).toBe(partial.installmentId);
    expect(created?.message).toContain('满 90 天仍未全额回款');
    expect(created?.resolved_at).toBeNull();

    // U-05 待补资料模块已删除：直接用业务口径 SQL 验证回款逾期条件，不再经 DataQualityRepository。
    expect(await isContractOverdue(partial.contractId, today)).toBe(true);
    for (const contract of [noShipment, recentShipment, splitShipment, paid]) {
      expect(await isContractOverdue(contract.contractId, today)).toBe(false);
    }

    const legacy = await env.DB.prepare('SELECT resolved_at FROM notification WHERE id = ?')
      .bind(legacyNotificationId)
      .first<{ resolved_at: string | null }>();
    expect(legacy?.resolved_at).not.toBeNull();

    await env.DB.prepare(
      `INSERT INTO payment_receipt (
         payment_installment_id, received_date, amount_cents, method,
         created_by_account_id, created_at
       ) VALUES (?, ?, 60000, 'bank_transfer', ?, ?)`,
    )
      .bind(partial.installmentId, today, accountId, scheduledFor)
      .run();
    await dispatchCronJobs(env, scheduledTime + 86_400_000);

    const resolved = await env.DB.prepare(
      `SELECT resolved_at FROM notification
       WHERE recipient_account_id = ? AND dedup_key = ?`,
    )
      .bind(accountId, `payment_overdue:contract:${partial.contractId}:shipment:${latestShipment}`)
      .first<{ resolved_at: string | null }>();
    expect(resolved?.resolved_at).not.toBeNull();
    expect(await isContractOverdue(partial.contractId, addDays(today, 1))).toBe(false);
  });

  it('supports notification stats, search q, category, and batch read', async () => {
    const login = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'notify-root', password: 'LocalDevPassw0rd!' }),
    });
    const cookie = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
    const statsRes = await call('/api/v1/notifications/stats', {
      headers: { Cookie: cookie },
    });
    expect(statsRes.status).toBe(200);
    const statsBody = (await statsRes.json()) as {
      data: {
        totalCount: number;
        unreadCount: number;
        readCount: number;
        pendingTaskCount: number;
        resolvedCount: number;
      };
    };
    expect(typeof statsBody.data.totalCount).toBe('number');
    expect(typeof statsBody.data.unreadCount).toBe('number');
    expect(typeof statsBody.data.readCount).toBe('number');
    expect(typeof statsBody.data.pendingTaskCount).toBe('number');
    expect(typeof statsBody.data.resolvedCount).toBe('number');

    const statusUnreadRes = await call('/api/v1/notifications?status=unread', {
      headers: { Cookie: cookie },
    });
    expect(statusUnreadRes.status).toBe(200);

    const statusResolvedRes = await call('/api/v1/notifications?status=resolved', {
      headers: { Cookie: cookie },
    });
    expect(statusResolvedRes.status).toBe(200);

    const searchRes = await call('/api/v1/notifications?q=回款', {
      headers: { Cookie: cookie },
    });
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as {
      data: { items: Array<{ id: number; title: string }> };
    };
    expect(Array.isArray(searchBody.data.items)).toBe(true);

    if (searchBody.data.items.length > 0) {
      const ids = searchBody.data.items.slice(0, 2).map((it) => it.id);
      const batchRes = await call('/api/v1/notifications/batch-read', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ ids }),
      });
      expect(batchRes.status).toBe(200);

      const batchUnreadRes = await call('/api/v1/notifications/batch-unread', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ ids }),
      });
      expect(batchUnreadRes.status).toBe(200);
    }
  });

  it('reveals related customer organization and contact for asset and payment notifications', async () => {
    // 本文件前面的用例用 2030 年时间点跑过 cron 清理，会删掉包括管理员在内的全部会话，
    // 因此这里必须重新登录，不能复用 adminCookie() 的缓存。
    const login = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'notify-root', password: 'LocalDevPassw0rd!' }),
    });
    expect(login.status).toBe(200);
    const cookie = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
    const me = await call('/api/v1/auth/me', { headers: { Cookie: cookie } });
    expect(me.status).toBe(200);
    const accountId = ((await me.json()) as { data: { id: number } }).data.id;
    const now = new Date().toISOString();
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    const orgResponse = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: `通知机构-${stamp}` }),
    });
    expect(orgResponse.status).toBe(201);
    const orgId = ((await orgResponse.json()) as { data: { id: number } }).data.id;

    const contactResponse = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: `通知联系人-${stamp}`,
        affiliation: { organizationUnitId: orgId, isPrimary: true },
      }),
    });
    expect(contactResponse.status).toBe(201);
    const contactId = ((await contactResponse.json()) as { data: { id: number } }).data.id;

    const assetResponse = await call('/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        sourceType: 'unknown',
        brand: `NotifyOrgBrand-${stamp}`,
        model: 'ORG1',
        ownerOrganizationUnitId: orgId,
        installedOrganizationUnitId: orgId,
        custodianContactId: contactId,
        lifecycleStatus: 'active',
      }),
    });
    expect(assetResponse.status).toBe(201);
    const assetId = ((await assetResponse.json()) as { data: { id: number } }).data.id;

    const assetNotification = await env.DB.prepare(
      `INSERT INTO notification (
         recipient_account_id, type, title, message, entity_type, entity_id, dedup_key, remind_at, created_at
       ) VALUES (?, 'warranty_expiry', '设备保修即将到期', '保修即将到期', 'asset', ?, ?, ?, ?)`,
    )
      .bind(accountId, assetId, `ctx-asset:${stamp}`, now, now)
      .run();
    const assetNotificationId = Number(assetNotification.meta.last_row_id);

    const { contractId, installmentId } = await seedShippedContract({
      accountId,
      contractNo: `RD${String(Date.now()).slice(-9)}`,
      shipmentDates: [],
    });
    const buyerName = `通知买方机构-${stamp}`;
    await env.DB.prepare(
      `INSERT INTO contract_party (
         contract_id, organization_unit_id, role, name_snapshot, contact_snapshot, created_at, updated_at
       ) VALUES (?, ?, 'buyer', ?, ?, ?, ?)`,
    )
      .bind(contractId, orgId, buyerName, `买方联系人-${stamp}`, now, now)
      .run();
    await env.DB.prepare(
      `INSERT INTO contract_party (
         contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at
       ) VALUES (?, ?, 'end_user', ?, ?, ?)`,
    )
      .bind(contractId, orgId, `通知最终用户-${stamp}`, now, now)
      .run();
    const paymentNotification = await env.DB.prepare(
      `INSERT INTO notification (
         recipient_account_id, type, title, message, entity_type, entity_id, dedup_key, remind_at, created_at
       ) VALUES (?, 'payment_overdue', '回款逾期提醒', '满 90 天仍未全额回款', 'payment_installment', ?, ?, ?, ?)`,
    )
      .bind(accountId, installmentId, `ctx-payment:${stamp}`, now, now)
      .run();
    const paymentNotificationId = Number(paymentNotification.meta.last_row_id);

    const list = await call(`/api/v1/notifications?q=${encodeURIComponent(`通知机构-${stamp}`)}`, {
      headers: { Cookie: cookie },
    });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as {
      data: {
        items: Array<{
          id: number;
          organizationId: number | null;
          organizationName: string | null;
          contactId: number | null;
          contactName: string | null;
        }>;
        total: number;
      };
    };

    const assetItem = listBody.data.items.find((item) => item.id === assetNotificationId);
    expect(assetItem).toBeDefined();
    expect(assetItem?.organizationId).toBe(orgId);
    expect(assetItem?.organizationName).toBe(`通知机构-${stamp}`);
    expect(assetItem?.contactId).toBe(contactId);
    expect(assetItem?.contactName).toBe(`通知联系人-${stamp}`);

    // 合同同时有买方与最终用户：JOIN 不得让同一通知重复出现或虚增总数
    expect(listBody.data.total).toBe(1);
    expect(listBody.data.items.map((item) => item.id)).toEqual([assetNotificationId]);

    const paymentList = await call(
      `/api/v1/notifications?q=${encodeURIComponent(`通知买方机构-${stamp}`)}`,
      { headers: { Cookie: cookie } },
    );
    expect(paymentList.status).toBe(200);
    const paymentBody = (await paymentList.json()) as {
      data: {
        items: Array<{
          id: number;
          organizationId: number | null;
          organizationName: string | null;
          contactName: string | null;
        }>;
        total: number;
      };
    };
    expect(paymentBody.data.total).toBe(1);
    const paymentItem = paymentBody.data.items.find((item) => item.id === paymentNotificationId);
    expect(paymentItem).toBeDefined();
    expect(paymentItem?.organizationId).toBe(orgId);
    expect(paymentItem?.organizationName).toBe(buyerName);
    expect(paymentItem?.contactName).toBe(`买方联系人-${stamp}`);

    const contactSearch = await call(
      `/api/v1/notifications?q=${encodeURIComponent(`通知联系人-${stamp}`)}`,
      { headers: { Cookie: cookie } },
    );
    expect(contactSearch.status).toBe(200);
    const contactSearchBody = (await contactSearch.json()) as {
      data: { items: Array<{ id: number }>; total: number };
    };
    expect(contactSearchBody.data.items.map((item) => item.id)).toEqual([assetNotificationId]);
  });

  it('sorts unread first, then read, then resolved by default', async () => {
    const login = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'notify-root', password: 'LocalDevPassw0rd!' }),
    });
    expect(login.status).toBe(200);
    const cookie = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
    const me = await call('/api/v1/auth/me', { headers: { Cookie: cookie } });
    expect(me.status).toBe(200);
    const accountId = ((await me.json()) as { data: { id: number } }).data.id;
    const stamp = `排序-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    const insert = async (
      label: string,
      remindAt: string,
      readAt: string | null,
      resolvedAt: string | null,
    ): Promise<number> => {
      const result = await env.DB.prepare(
        `INSERT INTO notification (
           recipient_account_id, type, title, message, entity_type, dedup_key,
           remind_at, read_at, resolved_at, created_at
         ) VALUES (?, 'system', ?, ?, 'system', ?, ?, ?, ?, ?)`,
      )
        .bind(
          accountId,
          `${stamp}-${label}`,
          `状态排序测试 ${stamp}`,
          `${stamp}-${label}`,
          remindAt,
          readAt,
          resolvedAt,
          remindAt,
        )
        .run();
      return Number(result.meta.last_row_id);
    };

    const unreadOld = await insert('未读-早', '2030-01-01T00:00:00.000Z', null, null);
    const unreadNew = await insert('未读-晚', '2035-01-01T00:00:00.000Z', null, null);
    const read = await insert('已读', '2034-01-01T00:00:00.000Z', '2034-01-02T00:00:00.000Z', null);
    const resolved = await insert(
      '已解决',
      '2036-01-01T00:00:00.000Z',
      '2036-01-02T00:00:00.000Z',
      '2036-01-03T00:00:00.000Z',
    );

    const list = await call(
      `/api/v1/notifications?q=${encodeURIComponent(`状态排序测试 ${stamp}`)}`,
      { headers: { Cookie: cookie } },
    );
    expect(list.status).toBe(200);
    const body = (await list.json()) as { data: { items: Array<{ id: number }> } };
    expect(body.data.items.map((item) => item.id)).toEqual([unreadNew, unreadOld, read, resolved]);
  });
});
