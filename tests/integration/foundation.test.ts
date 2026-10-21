import { auditStatement } from '../../api/src/db/transaction/audit-and-settings';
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

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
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

describe('foundation dashboard and data quality', () => {
  it('filters audit logs by exact entity identity, paginates, validates IDs and preserves admin access', async () => {
    const cookie = await adminCookie();
    for (const [type, id, action] of [
      ['contract', 776655, 'contract.test'],
      ['contract', 776655, 'contract.test'],
      ['contract', 776656, 'contract.test'],
      ['delivery_order', 776655, 'delivery_order.test'],
    ] as const) {
      await env.DB.prepare(
        'INSERT INTO audit_log(action,entity_type,entity_id,request_id,created_at) VALUES(?,?,?,?,?)',
      )
        .bind(action, type, id, crypto.randomUUID(), '2026-10-19T00:00:00.000Z')
        .run();
    }
    const path = '/api/v1/system/audit-logs?entityType=contract&entityId=776655&limit=1';
    const first = await call(path, { headers: { Cookie: cookie } });
    expect(first.status).toBe(200);
    const body = (await first.json()) as {
      data: {
        items: { id: number; entityType: string; entityId: number }[];
        page: { nextCursor: string };
      };
    };
    expect(body.data.items).toHaveLength(1);
    expect(body.data.items[0]).toMatchObject({ entityType: 'contract', entityId: 776655 });
    expect(body.data.page.nextCursor).toBeTruthy();
    const next = await call(`${path}&cursor=${encodeURIComponent(body.data.page.nextCursor)}`, {
      headers: { Cookie: cookie },
    });
    const second = (await next.json()) as typeof body;
    expect(second.data.items).toHaveLength(1);
    expect(second.data.items[0]).toMatchObject({ entityType: 'contract', entityId: 776655 });
    expect(second.data.items[0]!.id).not.toBe(body.data.items[0]!.id);
    expect(second.data.page.nextCursor).toBeNull();
    for (const query of [
      'entityType=contract&entityId=0',
      'entityType=contract&entityId=1.5',
      'entityType=contract&entityId=nope',
      'entityType=contract&entityId=9007199254740992',
      'entityId=776655',
    ]) {
      expect(
        (await call(`/api/v1/system/audit-logs?${query}`, { headers: { Cookie: cookie } })).status,
      ).toBe(422);
    }
    expect((await call(path)).status).toBe(401);
    const created = await call('/api/v1/system/accounts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        username: 'audit.viewer',
        displayName: '记录测试',
        temporaryPassword: 'LocalDevPassw0rd!',
      }),
    });
    expect(created.status).toBe(201);
    await env.DB.prepare(
      "UPDATE account SET must_change_password=0 WHERE username_normalized='audit.viewer'",
    ).run();
    const login = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'audit.viewer', password: 'LocalDevPassw0rd!' }),
    });
    expect(login.status).toBe(200);
    expect(
      (await call(path, { headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieFrom(login)}` } }))
        .status,
    ).toBe(403);
  });

  it('loads protected structured audit details and exact paginated causality without legacy credentials', async () => {
    const cookie = await adminCookie();
    const account = await env.DB.prepare(
      "SELECT id FROM account WHERE username_normalized='root'",
    ).first<{ id: number }>();
    const requestId = crypto.randomUUID();
    const operationId = crypto.randomUUID();
    const now = '2026-10-16T06:00:00.000Z';
    const root = auditStatement({
      accountId: account!.id,
      action: 'contract.test',
      entityType: 'contract',
      entityId: 998877,
      after: { title: '详情测试', phone: '13800000000' },
      requestId,
      ipHash: 'private-ip',
      createdAt: now,
      metadata: { operationId },
    });
    const result = await env.DB.prepare(root.sql)
      .bind(...root.params)
      .run();
    const rootId = Number(result.meta.last_row_id);
    for (let index = 0; index < 23; index++) {
      const child = auditStatement({
        accountId: account!.id,
        action: 'contract_item.test',
        entityType: 'contract_item',
        entityId: 800000 + index,
        after: { contractId: 998877, quantity: index + 1 },
        requestId,
        ipHash: null,
        createdAt: now,
        metadata: { causedByOperationId: operationId },
      });
      await env.DB.prepare(child.sql)
        .bind(...child.params)
        .run();
    }
    const detail = await call(`/api/v1/system/audit-logs/${rootId}`, {
      headers: { Cookie: cookie },
    });
    expect(detail.status).toBe(200);
    const body = (await detail.json()) as {
      data: { trace: { operationId: string }; snapshots: { after: Record<string, unknown> } };
    };
    expect(body.data.trace.operationId).toBe(operationId);
    expect(body.data.snapshots.after).toEqual({ title: '详情测试' });
    expect(JSON.stringify(body)).not.toContain('private-ip');
    const page = await call(`/api/v1/system/audit-logs/${rootId}/related?limit=20`, {
      headers: { Cookie: cookie },
    });
    const first = (await page.json()) as {
      data: { items: Array<{ id: number }>; page: { nextBeforeId: number } };
    };
    expect(first.data.items).toHaveLength(20);
    expect(first.data.page.nextBeforeId).toBeGreaterThan(rootId);
    const next = await call(
      `/api/v1/system/audit-logs/${rootId}/related?limit=20&beforeId=${first.data.page.nextBeforeId}`,
      { headers: { Cookie: cookie } },
    );
    const second = (await next.json()) as {
      data: { items: Array<{ id: number }>; page: { nextBeforeId: number | null } };
    };
    expect(second.data.items).toHaveLength(3);
    expect(second.data.page.nextBeforeId).toBeNull();
    expect(new Set([...first.data.items, ...second.data.items].map((row) => row.id)).size).toBe(23);
    const childRelated = await call(
      `/api/v1/system/audit-logs/${second.data.items[0]!.id}/related?limit=100`,
      { headers: { Cookie: cookie } },
    );
    expect(
      ((await childRelated.json()) as { data: { items: Array<{ id: number }> } }).data.items.some(
        (row) => row.id === rootId,
      ),
    ).toBe(true);
    expect((await call(`/api/v1/system/audit-logs/${rootId}`)).status).toBe(401);
    expect(
      (
        await call(`/api/v1/system/audit-logs/${rootId}/related?limit=101`, {
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(422);
    const legacy = await env.DB.prepare(
      "INSERT INTO audit_log(account_id,action,entity_type,entity_id,after_json,request_id,created_at) VALUES(?,'legacy.test','contract',998877,?,?,?)",
    )
      .bind(
        account!.id,
        JSON.stringify({
          title: '历史',
          signature: '{\"phone\":\"13800000000\",\"password\":\"old-secret\"}',
          inputFingerprint: 'legacy-input',
          contactSnapshot: '13900000000',
        }),
        crypto.randomUUID(),
        now,
      )
      .run();
    const old = await call(`/api/v1/system/audit-logs/${Number(legacy.meta.last_row_id)}`, {
      headers: { Cookie: cookie },
    });
    expect(old.status).toBe(200);
    const oldBody = (await old.json()) as {
      data: { trace: unknown; snapshots: { after: Record<string, unknown> } };
    };
    expect(oldBody.data.trace).toBeNull();
    expect(oldBody.data.snapshots.after).toEqual({ title: '历史' });
    expect(
      (await call('/api/v1/system/audit-logs/0', { headers: { Cookie: cookie } })).status,
    ).toBe(422);
    expect(
      (await call('/api/v1/system/audit-logs/99999999', { headers: { Cookie: cookie } })).status,
    ).toBe(404);
  });

  it('F dashboard: reports entered-contact orgs not related-orgs, and lists quality issues', async () => {
    const cookie = await adminCookie();
    const keyOrg = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: '重点无负责人大学', importance: 'key' }),
    });
    expect(keyOrg.status).toBe(201);
    const keyBody = (await json<{ data: { id: number; rowVersion: number } }>(keyOrg)).data;
    const cleared = await call(`/api/v1/organization-units/${keyBody.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ ownerAccountId: null, rowVersion: keyBody.rowVersion }),
    });
    expect(cleared.status).toBe(200);
    const lab = await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'laboratory', name: '质量实验室' }),
    });
    const labId = (await json<{ data: { id: number } }>(lab)).data.id;
    await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'laboratory', name: '质量实验室', confirmSimilar: true }),
    });
    const contact = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: '无联系方式老师',
        affiliation: { organizationUnitId: labId },
      }),
    });
    expect(contact.status).toBe(201);
    const contactBody = (
      await json<{ data: { id: number; affiliations: Array<{ id: number }> } }>(contact)
    ).data;
    await call(
      `/api/v1/contacts/${contactBody.id}/affiliations/${contactBody.affiliations[0]?.id}/end`,
      {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ endDate: '2026-01-01' }),
      },
    );
    await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: '重复电话甲',
        phone: '139-0000-2222',
        affiliation: { organizationUnitId: labId },
      }),
    });
    await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        name: '重复电话乙',
        phone: '(139) 0000 2222',
        confirmDuplicate: true,
        affiliation: { organizationUnitId: labId },
      }),
    });

    const dashboard = await call('/api/v1/dashboard/foundation', { headers: { Cookie: cookie } });
    expect(dashboard.status).toBe(200);
    const dash = (
      await json<{
        data: {
          keyOrganizationCount: number;
          organizationsWithContactsEntered: number;
          contactCount: number;
          canViewCustomerMap: boolean;
        };
      }>(dashboard)
    ).data;
    expect(dash.canViewCustomerMap).toBe(true);
    expect(dash.keyOrganizationCount).toBeGreaterThanOrEqual(1);
    expect(dash.organizationsWithContactsEntered).toBeGreaterThanOrEqual(1);
    expect(dash.contactCount).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(dash)).not.toContain('已建立关系');

    // 2026-09-07 待补资料模块永久删除（U-05）：/data-quality/foundation 端点不再注册。
    expect(
      (await call('/api/v1/data-quality/foundation', { headers: { Cookie: cookie } })).status,
    ).toBe(404);
  });

  it('F audit: filters by action and returns field-level diffs', async () => {
    const cookie = await adminCookie();
    await call('/api/v1/organization-units', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'university', name: '审计筛选大学' }),
    });
    const filtered = await call('/api/v1/system/audit-logs?action=organization.create&limit=10', {
      headers: { Cookie: cookie },
    });
    expect(filtered.status).toBe(200);
    const body = await json<{
      data: {
        items: Array<{ action: string; diffs: Array<{ field: string }> }>;
        page: { nextCursor: string | null };
      };
    }>(filtered);
    expect(body.data.items.length).toBeGreaterThan(0);
    expect(body.data.items.every((item) => item.action === 'organization.create')).toBe(true);
    expect(
      body.data.items.some((item) => item.diffs.some((diff) => diff.field.includes('name'))),
    ).toBe(true);
    expect(JSON.stringify(body.data.items[0])).not.toMatch(/"before_json"|"after_json"/);
    const orgCreateItem = body.data.items.find((item) => item.entityTitle === '审计筛选大学');
    expect(orgCreateItem).toBeDefined();
    expect(orgCreateItem?.accountUsername || orgCreateItem?.accountDisplayName).toBeTruthy();
  });

  it('dashboard recent lists are bounded', async () => {
    const cookie = await adminCookie();
    const dashboard = await call('/api/v1/dashboard/foundation', { headers: { Cookie: cookie } });
    expect(dashboard.status).toBe(200);
    const data = (
      await json<{
        data: { recentOrganizations: unknown[]; recentContacts: unknown[] };
      }>(dashboard)
    ).data;
    expect(data.recentOrganizations.length).toBeLessThanOrEqual(8);
    expect(data.recentContacts.length).toBeLessThanOrEqual(8);
  });

  it('audit logs paginate with a cursor', async () => {
    const cookie = await adminCookie();
    const first = await call('/api/v1/system/audit-logs?limit=1', { headers: { Cookie: cookie } });
    expect(first.status).toBe(200);
    const firstBody = await json<{
      data: { items: Array<{ id: number }>; page: { nextCursor: string | null } };
    }>(first);
    expect(firstBody.data.items).toHaveLength(1);
    if (firstBody.data.page.nextCursor) {
      const second = await call(
        `/api/v1/system/audit-logs?limit=1&cursor=${encodeURIComponent(firstBody.data.page.nextCursor)}`,
        { headers: { Cookie: cookie } },
      );
      expect(second.status).toBe(200);
      const secondBody = await json<{ data: { items: Array<{ id: number }> } }>(second);
      expect(secondBody.data.items[0]?.id).not.toBe(firstBody.data.items[0]?.id);
    }
  });
});
