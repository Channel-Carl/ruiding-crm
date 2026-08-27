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

let adminCookieValue = '';

async function adminCookie(): Promise<string> {
  if (adminCookieValue) return adminCookieValue;
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'probe-admin',
      displayName: '安全探针',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'probe-admin', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

describe('security probes (5D02)', () => {
  it('treats SQL injection in q as a bound search string (no 5xx)', async () => {
    const cookie = await adminCookie();
    const payloads = [
      `' OR 1=1 --`,
      `1'; DROP TABLE organization_unit; --`,
      `%'; SELECT * FROM account; --`,
    ];

    for (const q of payloads) {
      const contacts = await call(`/api/v1/contacts?q=${encodeURIComponent(q)}`, {
        headers: { Cookie: cookie },
      });
      expect(contacts.status, `contacts q=${q}`).toBe(200);
      const orgSearch = await call(`/api/v1/organization-units/search?q=${encodeURIComponent(q)}`, {
        headers: { Cookie: cookie },
      });
      expect(orgSearch.status, `org search q=${q}`).toBe(200);
    }
  });

  it('rejects oversized pageSize (not accepted as successful list)', async () => {
    const cookie = await adminCookie();
    const response = await call('/api/v1/opportunities?pageSize=999', { headers: { Cookie: cookie } });
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it('blocks sort injection by falling back to whitelisted columns', async () => {
    const cookie = await adminCookie();
    const malicious = encodeURIComponent('id; DROP TABLE opportunity; --');
    const response = await call(`/api/v1/opportunities?sort=${malicious}`, {
      headers: { Cookie: cookie },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { items: unknown[] } };
    expect(Array.isArray(body.data.items)).toBe(true);
  });

  it('rejects unauthenticated access to list endpoints with 401', async () => {
    expect((await call('/api/v1/contacts')).status).toBe(401);
    expect((await call('/api/v1/opportunities')).status).toBe(401);
  });

  it('ignores a forged X-Request-Id and issues a server id', async () => {
    const response = await call('/api/v1/health', { headers: { 'X-Request-Id': 'attacker-id-xxxxxxxx' } });
    const id = response.headers.get('x-request-id') ?? '';
    expect(id).toMatch(/^req_[0-9a-fA-F-]{8,64}$/);
    expect(id).not.toBe('attacker-id-xxxxxxxx');
  });

  it('rejects oversized JSON bodies', async () => {
    const cookie = await adminCookie();
    const response = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: 'x'.repeat(300_000) }),
    });
    expect(response.status).toBe(422);
  });

  it('health payload omits version and environment', async () => {
    const response = await call('/api/v1/health');
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Record<string, unknown> };
    expect(body.data).not.toHaveProperty('version');
    expect(body.data).not.toHaveProperty('environment');
    expect(body.data).toEqual({ status: 'ok', database: 'reachable' });
  });
});
