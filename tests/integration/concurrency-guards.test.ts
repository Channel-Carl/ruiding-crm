import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { PERMISSION_MODULES } from '@ruiding/shared';

const origin = env.APP_ORIGIN;

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  return callWithDb(env.DB, path, init);
}

async function callWithDb(db: unknown, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Origin') && init.method && init.method !== 'GET') {
    headers.set('Origin', origin);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const requestEnv = { ...env, DB: db };
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://localhost${path}`, { ...init, headers }),
    requestEnv,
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

type BatchHook = (
  statements: D1PreparedStatement[],
) => Promise<D1PreparedStatement[] | void> | D1PreparedStatement[] | void;

function dbWithBatchHook(hook: BatchHook): D1Database {
  const real = env.DB;
  return {
    prepare: ((query: string, ...values: unknown[]) =>
      real.prepare(query, ...values)) as D1Database['prepare'],
    batch: (async (statements: D1PreparedStatement[]) => {
      const replacement = await hook(statements);
      return real.batch(replacement ?? statements);
    }) as D1Database['batch'],
  } as unknown as D1Database;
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

async function createOrg(cookie: string, body: Record<string, unknown>): Promise<{ id: number }> {
  const response = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(201);
  return (await json<{ data: { id: number } }>(response)).data;
}

type ContactDetail = {
  id: number;
  rowVersion: number;
  affiliations: Array<{ organizationUnitId: number }>;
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

async function scalar<T>(sql: string, ...params: unknown[]): Promise<T | null> {
  const row = await env.DB.prepare(sql)
    .bind(...params)
    .first<{ value: T }>();
  return row?.value ?? null;
}

async function createSalesAccount(
  adminCookieValue: string,
  username: string,
  isAdmin: boolean,
): Promise<number> {
  const created = await call('/api/v1/system/accounts', {
    method: 'POST',
    headers: { Cookie: adminCookieValue },
    body: JSON.stringify({
      username,
      displayName: username,
      temporaryPassword: 'TempPassword12',
      isAdmin,
    }),
  });
  expect(created.status).toBe(201);
  return (await json<{ data: { id: number } }>(created)).data.id;
}

async function accountRow(id: number): Promise<{
  is_active: number;
  is_admin: number;
  row_version: number;
}> {
  const row = await env.DB.prepare(
    'SELECT is_active, is_admin, row_version FROM account WHERE id = ?',
  )
    .bind(id)
    .first<{ is_active: number; is_admin: number; row_version: number }>();
  expect(row).toBeDefined();
  return row!;
}

describe('merge batch-window conflicts', () => {
  it('G01: contact merge rolls back fully when target version changes before the batch', async () => {
    const cookie = await adminCookie();
    const orgA = await createOrg(cookie, { type: 'university', name: '并发来源大学' });
    const orgB = await createOrg(cookie, { type: 'university', name: '并发目标大学' });
    const topicResponse = await call('/api/v1/research-topics', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: '并发守卫方向' }),
    });
    const topicId = (await json<{ data: { id: number } }>(topicResponse)).data.id;
    const source = await createContact(cookie, {
      name: '并发来源老师',
      affiliation: { organizationUnitId: orgA.id, startDate: '2020-01-01' },
    });
    const topicsPut = await call(`/api/v1/contacts/${source.id}/topics`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ topicIds: [topicId], rowVersion: source.rowVersion }),
    });
    expect(topicsPut.status).toBe(200);
    const target = await createContact(cookie, {
      name: '并发目标老师',
      affiliation: { organizationUnitId: orgB.id, startDate: '2020-01-01' },
    });

    const preview = await call(
      `/api/v1/contacts/${source.id}/merge-preview?targetId=${target.id}`,
      {
        headers: { Cookie: cookie },
      },
    );
    const previewBody = (
      await json<{
        data: { previewHash: string; sourceRowVersion: number; targetRowVersion: number };
      }>(preview)
    ).data;

    const hooked = dbWithBatchHook(async () => {
      await env.DB.prepare(
        'UPDATE contact SET updated_at = updated_at, row_version = row_version + 1 WHERE id = ?',
      )
        .bind(target.id)
        .run();
    });
    const merged = await callWithDb(hooked, `/api/v1/contacts/${source.id}/merge`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        targetId: target.id,
        rowVersion: previewBody.sourceRowVersion,
        targetRowVersion: previewBody.targetRowVersion,
        previewHash: previewBody.previewHash,
        reason: '并发窗口合并',
      }),
    });
    expect(merged.status).toBe(409);
    expect((await json<{ error: { code: string } }>(merged)).error.code).toBe('STALE_WRITE');

    expect(
      await scalar<number>(
        'SELECT COUNT(*) AS value FROM contact_affiliation WHERE contact_id = ?',
        source.id,
      ),
    ).toBe(1);
    expect(
      await scalar<number>(
        'SELECT COUNT(*) AS value FROM contact_topic WHERE contact_id = ?',
        source.id,
      ),
    ).toBe(1);
    expect(
      await scalar<number>(
        'SELECT COUNT(*) AS value FROM contact_affiliation WHERE contact_id = ?',
        target.id,
      ),
    ).toBe(1);
    expect(
      await scalar<number>(
        "SELECT COUNT(*) AS value FROM entity_merge_map WHERE entity_type = 'contact' AND source_id = ?",
        source.id,
      ),
    ).toBe(0);
    expect(
      await scalar<number>(
        "SELECT COUNT(*) AS value FROM audit_log WHERE action = 'contact.merge' AND entity_id = ?",
        target.id,
      ),
    ).toBe(0);
    expect(
      await scalar<string>('SELECT archived_at AS value FROM contact WHERE id = ?', source.id),
    ).toBeNull();
  });

  it('G02: organization merge rolls back fully when target version changes before the batch', async () => {
    const cookie = await adminCookie();
    const source = await createOrg(cookie, { type: 'university', name: '并发来源学院' });
    const target = await createOrg(cookie, { type: 'university', name: '并发目标学院' });
    const child = await createOrg(cookie, {
      parentId: source.id,
      type: 'department',
      name: '并发子系',
    });
    const sourceDetail = await call(`/api/v1/organization-units/${source.id}`, {
      headers: { Cookie: cookie },
    });
    const sourceRowVersion = (await json<{ data: { rowVersion: number } }>(sourceDetail)).data
      .rowVersion;
    const topicResponse = await call('/api/v1/research-topics', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: '机构并发方向' }),
    });
    const topicId = (await json<{ data: { id: number } }>(topicResponse)).data.id;
    const topicsPut = await call(`/api/v1/organization-units/${source.id}/topics`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: sourceRowVersion, topicIds: [topicId] }),
    });
    expect(topicsPut.status).toBe(200);
    const affiliated = await createContact(cookie, {
      name: '机构并发老师',
      affiliation: { organizationUnitId: source.id, startDate: '2019-01-01' },
    });
    expect(affiliated.affiliations).toHaveLength(1);

    const preview = await call(
      `/api/v1/organization-units/${source.id}/merge-preview?targetId=${target.id}`,
      { headers: { Cookie: cookie } },
    );
    const previewBody = (
      await json<{
        data: { previewHash: string; sourceRowVersion: number; targetRowVersion: number };
      }>(preview)
    ).data;

    const hooked = dbWithBatchHook(async () => {
      await env.DB.prepare(
        'UPDATE organization_unit SET updated_at = updated_at, row_version = row_version + 1 WHERE id = ?',
      )
        .bind(target.id)
        .run();
    });
    const merged = await callWithDb(hooked, `/api/v1/organization-units/${source.id}/merge`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        targetId: target.id,
        rowVersion: previewBody.sourceRowVersion,
        targetRowVersion: previewBody.targetRowVersion,
        previewHash: previewBody.previewHash,
        reason: '并发窗口合并',
      }),
    });
    expect(merged.status).toBe(409);
    expect((await json<{ error: { code: string } }>(merged)).error.code).toBe('STALE_WRITE');

    expect(
      await scalar<number>(
        'SELECT COUNT(*) AS value FROM organization_topic WHERE organization_unit_id = ?',
        source.id,
      ),
    ).toBe(1);
    expect(
      await scalar<number>(
        'SELECT COUNT(*) AS value FROM contact_affiliation WHERE organization_unit_id = ?',
        source.id,
      ),
    ).toBe(1);
    expect(
      await scalar<number>(
        'SELECT parent_id AS value FROM organization_unit WHERE id = ?',
        child.id,
      ),
    ).toBe(source.id);
    expect(
      await scalar<number>(
        "SELECT COUNT(*) AS value FROM entity_merge_map WHERE entity_type = 'organization_unit' AND source_id = ?",
        source.id,
      ),
    ).toBe(0);
    expect(
      await scalar<number>(
        "SELECT COUNT(*) AS value FROM audit_log WHERE action = 'organization.merge' AND entity_id = ?",
        target.id,
      ),
    ).toBe(0);
    expect(
      await scalar<string>(
        'SELECT archived_at AS value FROM organization_unit WHERE id = ?',
        source.id,
      ),
    ).toBeNull();
  });
});

describe('relation replacement conflicts', () => {
  it('G03: stale permission replacement must not rewrite the permission matrix', async () => {
    const cookie = await adminCookie();
    const salesId = await createSalesAccount(cookie, 'stale.perm', false);
    const salesBefore = await accountRow(salesId);

    const hooked = dbWithBatchHook(async () => {
      await env.DB.prepare('UPDATE account SET row_version = row_version + 1 WHERE id = ?')
        .bind(salesId)
        .run();
    });
    const replaced = await callWithDb(hooked, `/api/v1/system/accounts/${salesId}/permissions`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion: salesBefore.row_version,
        permissions: PERMISSION_MODULES.map((moduleName) => ({
          module: moduleName,
          canView: moduleName === 'dashboard',
          canEdit: false,
          canArchive: false,
        })),
      }),
    });
    expect(replaced.status).toBe(409);
    expect((await json<{ error: { code: string } }>(replaced)).error.code).toBe('STALE_WRITE');

    const matrixAfter = await env.DB.prepare(
      'SELECT module, can_view, can_edit, can_archive FROM account_permission WHERE account_id = ? ORDER BY module',
    )
      .bind(salesId)
      .all<{ module: string; can_view: number; can_edit: number; can_archive: number }>();
    expect(matrixAfter.results).toHaveLength(0);
    expect((await accountRow(salesId)).row_version).toBe(salesBefore.row_version + 1);
    expect(
      await scalar<number>(
        "SELECT COUNT(*) AS value FROM audit_log WHERE action = 'account.permissions' AND entity_id = ?",
        salesId,
      ),
    ).toBe(0);
  });

  it('G04: stale organization topics replacement must not rewrite topics', async () => {
    const cookie = await adminCookie();
    const org = await createOrg(cookie, { type: 'university', name: '过期主题机构' });
    const orgDetail = await call(`/api/v1/organization-units/${org.id}`, {
      headers: { Cookie: cookie },
    });
    const orgRowVersion = (await json<{ data: { rowVersion: number } }>(orgDetail)).data.rowVersion;
    const topicResponse = await call('/api/v1/research-topics', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: '过期主题方向' }),
    });
    const topicId = (await json<{ data: { id: number } }>(topicResponse)).data.id;

    const hooked = dbWithBatchHook(async () => {
      await env.DB.prepare(
        'UPDATE organization_unit SET row_version = row_version + 1 WHERE id = ?',
      )
        .bind(org.id)
        .run();
    });
    const replaced = await callWithDb(hooked, `/api/v1/organization-units/${org.id}/topics`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: orgRowVersion, topicIds: [topicId] }),
    });
    expect(replaced.status).toBe(409);
    expect((await json<{ error: { code: string } }>(replaced)).error.code).toBe('STALE_WRITE');

    expect(
      await scalar<number>(
        'SELECT COUNT(*) AS value FROM organization_topic WHERE organization_unit_id = ?',
        org.id,
      ),
    ).toBe(0);
    expect(
      await scalar<number>(
        "SELECT COUNT(*) AS value FROM audit_log WHERE action = 'organization.topics' AND entity_id = ?",
        org.id,
      ),
    ).toBe(0);
  });

  it('G05: stale contact topics replacement must not rewrite topics and writes audit only on success', async () => {
    const cookie = await adminCookie();
    const org = await createOrg(cookie, { type: 'university', name: '联系人主题机构' });
    const contact = await createContact(cookie, {
      name: '主题老师',
      affiliation: { organizationUnitId: org.id, startDate: '2021-01-01' },
    });
    const topicResponse = await call('/api/v1/research-topics', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: '联系人主题方向' }),
    });
    const topicId = (await json<{ data: { id: number } }>(topicResponse)).data.id;

    const hooked = dbWithBatchHook(async () => {
      await env.DB.prepare('UPDATE contact SET row_version = row_version + 1 WHERE id = ?')
        .bind(contact.id)
        .run();
    });
    const replaced = await callWithDb(hooked, `/api/v1/contacts/${contact.id}/topics`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ topicIds: [topicId], rowVersion: contact.rowVersion }),
    });
    expect(replaced.status).toBe(409);
    expect((await json<{ error: { code: string } }>(replaced)).error.code).toBe('STALE_WRITE');

    expect(
      await scalar<number>(
        'SELECT COUNT(*) AS value FROM contact_topic WHERE contact_id = ?',
        contact.id,
      ),
    ).toBe(0);
    expect(
      await scalar<number>(
        "SELECT COUNT(*) AS value FROM audit_log WHERE action = 'contact.topics' AND entity_id = ?",
        contact.id,
      ),
    ).toBe(0);

    const refreshed = await call(`/api/v1/contacts/${contact.id}`, { headers: { Cookie: cookie } });
    expect(refreshed.status).toBe(200);
    const freshVersion = (await json<{ data: ContactDetail }>(refreshed)).data.rowVersion;
    const successPut = await call(`/api/v1/contacts/${contact.id}/topics`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ topicIds: [topicId], rowVersion: freshVersion }),
    });
    expect(successPut.status).toBe(200);
    expect(
      await scalar<number>(
        "SELECT COUNT(*) AS value FROM audit_log WHERE action = 'contact.topics' AND entity_id = ?",
        contact.id,
      ),
    ).toBeGreaterThanOrEqual(1);
  });
});

describe('sensitive account operations atomicity', () => {
  async function setupDeactivatedTarget(
    username: string,
  ): Promise<{ salesId: number; userCookie: string; salesRowVersion: number }> {
    const cookie = await adminCookie();
    const salesId = await createSalesAccount(cookie, username, false);
    const login = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password: 'TempPassword12' }),
    });
    expect(login.status).toBe(200);
    const userCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
    const me = await call('/api/v1/auth/me', { headers: { Cookie: userCookie } });
    expect(me.status).toBe(200);
    const meBody = (await json<{ data: { rowVersion: number } }>(me)).data;
    return { salesId, userCookie, salesRowVersion: meBody.rowVersion };
  }

  it('G06: failed post-deactivation step leaves account active with sessions intact and no audit', async () => {
    const setup = await setupDeactivatedTarget('atomic.deact');
    const hooked = dbWithBatchHook((statements) => [
      ...statements,
      env.DB.prepare('INSERT INTO deliberately_missing_table (id) VALUES (1)'),
    ]);
    const patched = await callWithDb(hooked, `/api/v1/system/accounts/${setup.salesId}`, {
      method: 'PATCH',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({ isActive: false, rowVersion: setup.salesRowVersion }),
    });
    expect(patched.status).toBeGreaterThanOrEqual(500);

    expect((await accountRow(setup.salesId)).is_active).toBe(1);
    const stillLoggedIn = await call('/api/v1/auth/me', { headers: { Cookie: setup.userCookie } });
    expect(stillLoggedIn.status).toBe(200);
    expect(
      await scalar<number>(
        "SELECT COUNT(*) AS value FROM audit_log WHERE action = 'account.update' AND entity_id = ?",
        setup.salesId,
      ),
    ).toBe(0);
  });

  it('G07: failed post-reset step leaves password untouched with sessions intact and no audit', async () => {
    const setup = await setupDeactivatedTarget('atomic.reset');
    const hashBefore = await env.DB.prepare(
      'SELECT password_hash, password_salt FROM account WHERE id = ?',
    )
      .bind(setup.salesId)
      .first<{ password_hash: string; password_salt: string }>();
    const hooked = dbWithBatchHook((statements) => [
      ...statements,
      env.DB.prepare('INSERT INTO deliberately_missing_table (id) VALUES (1)'),
    ]);
    const reset = await callWithDb(
      hooked,
      `/api/v1/system/accounts/${setup.salesId}/reset-password`,
      {
        method: 'POST',
        headers: { Cookie: await adminCookie() },
        body: JSON.stringify({
          temporaryPassword: 'BrandNewPass123',
          rowVersion: setup.salesRowVersion,
        }),
      },
    );
    expect(reset.status).toBeGreaterThanOrEqual(500);

    const hashAfter = await env.DB.prepare(
      'SELECT password_hash, password_salt FROM account WHERE id = ?',
    )
      .bind(setup.salesId)
      .first<{ password_hash: string; password_salt: string }>();
    expect(hashAfter?.password_hash).toBe(hashBefore?.password_hash);
    expect(hashAfter?.password_salt).toBe(hashBefore?.password_salt);
    const stillLoggedIn = await call('/api/v1/auth/me', { headers: { Cookie: setup.userCookie } });
    expect(stillLoggedIn.status).toBe(200);
    expect(
      await scalar<number>(
        "SELECT COUNT(*) AS value FROM audit_log WHERE action = 'account.reset_password' AND entity_id = ?",
        setup.salesId,
      ),
    ).toBe(0);
  });
});

describe('last active admin protection', () => {
  it('G09: version conflict during last-admin demotion reports STALE_WRITE not LAST_ADMIN_REQUIRED', async () => {
    const cookie = await adminCookie();
    const protectedAdminId = await createSalesAccount(cookie, 'third.admin', true);
    await env.DB.prepare(
      `UPDATE system_setting
       SET value_json = CAST(? AS TEXT)
       WHERE key = 'security.super_admin_account_id'`,
    )
      .bind(protectedAdminId)
      .run();
    const me = await call('/api/v1/auth/me', { headers: { Cookie: cookie } });
    const meBody = (await json<{ data: { id: number; rowVersion: number } }>(me)).data;

    const hooked = dbWithBatchHook(async () => {
      await env.DB.prepare('UPDATE account SET row_version = row_version + 1 WHERE id = ?')
        .bind(meBody.id)
        .run();
    });
    const deactivated = await callWithDb(hooked, `/api/v1/system/accounts/${meBody.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ isActive: false, rowVersion: meBody.rowVersion }),
    });
    expect(deactivated.status).toBe(409);
    expect((await json<{ error: { code: string } }>(deactivated)).error.code).toBe('STALE_WRITE');
    expect((await accountRow(meBody.id)).is_active).toBe(1);
  });

  it('G08: concurrent demotion of every other admin cannot deactivate the last one', async () => {
    const cookie = await adminCookie();
    const protectedAdminId = await createSalesAccount(cookie, 'second.admin', true);
    await env.DB.prepare(
      `UPDATE system_setting
       SET value_json = CAST(? AS TEXT)
       WHERE key = 'security.super_admin_account_id'`,
    )
      .bind(protectedAdminId)
      .run();
    const me = await call('/api/v1/auth/me', { headers: { Cookie: cookie } });
    const meBody = (await json<{ data: { id: number; rowVersion: number } }>(me)).data;
    expect(
      await scalar<number>(
        'SELECT COUNT(*) AS value FROM account WHERE is_admin = 1 AND is_active = 1',
      ),
    ).toBeGreaterThanOrEqual(2);

    const hooked = dbWithBatchHook(async () => {
      await env.DB.prepare(
        'UPDATE account SET is_active = 0, row_version = row_version + 1 WHERE is_admin = 1 AND is_active = 1 AND id <> ?',
      )
        .bind(meBody.id)
        .run();
      expect(
        await scalar<number>(
          'SELECT COUNT(*) AS value FROM account WHERE is_admin = 1 AND is_active = 1',
        ),
      ).toBe(1);
    });
    const deactivated = await callWithDb(hooked, `/api/v1/system/accounts/${meBody.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ isActive: false, rowVersion: meBody.rowVersion }),
    });
    expect(deactivated.status).toBe(422);
    expect((await json<{ error: { code: string } }>(deactivated)).error.code).toBe(
      'LAST_ADMIN_REQUIRED',
    );

    const rootRow = await accountRow(meBody.id);
    expect(rootRow.is_active).toBe(1);
    expect(rootRow.is_admin).toBe(1);
    expect(
      await scalar<number>(
        'SELECT COUNT(*) AS value FROM account WHERE is_admin = 1 AND is_active = 1',
      ),
    ).toBe(1);
  });
});
