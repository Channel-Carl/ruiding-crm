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
  if (adminCookieValue) {
    return adminCookieValue;
  }
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({ username: 'opp-stats-root', displayName: '统计管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'opp-stats-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Beijing calendar month window around now. */
function beijingMonth(): { midOfMonth: string; monthEnd: string; nextMonthStart: string } {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    midOfMonth: `${year}-${pad2(month)}-15`,
    monthEnd,
    nextMonthStart: `${nextYear}-${pad2(nextMonth)}-01`,
  };
}

interface Fixture {
  orgName: string;
  ids: { a: number; b: number; c: number; d: number };
}

let fixtureData: Fixture | null = null;

async function fixture(): Promise<Fixture> {
  if (fixtureData) {
    return fixtureData;
  }
  const cookie = await adminCookie();
  const orgName = `统计大学-${Date.now()}-${Math.random()}`;
  const orgResponse = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ type: 'university', name: orgName }),
  });
  const orgId = ((await orgResponse.json()) as { data: { id: number } }).data.id;
  const window = beijingMonth();

  async function createOpp(body: Record<string, unknown>): Promise<number> {
    const response = await call('/api/v1/opportunities', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ organizationUnitId: orgId, ...body }),
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { data: { id: number } }).data.id;
  }

  // A: healthy tracked deal created "two months ago" (prev-month snapshot).
  const a = await createOpp({
    title: '统计A-跟进中',
    source: 'outbound',
    amountCents: 10000,
    expectedCloseDate: window.midOfMonth,
    currentBlocker: '跟进中',
  });
  // B: quoted deal expected next month.
  const b = await createOpp({
    title: '统计B-已报价',
    source: 'referral',
    amountCents: 20000,
    expectedCloseDate: window.nextMonthStart,
    currentBlocker: '已报价',
  });
  // C: untracked stale deal.
  const c = await createOpp({
    title: '统计C-停滞',
    source: 'website',
    amountCents: 5000,
  });
  // D: already won deal. Its historical win date must not exclude it from the
  // current-status tracking distribution.
  const d = await createOpp({
    title: '统计D-成交',
    source: 'exhibition',
    amountCents: 30000,
    expectedCloseDate: window.monthEnd,
  });

  const twoMonthsAgoIso = new Date(Date.now() - 62 * 24 * 3600 * 1000).toISOString();
  const sixtyDaysAgoIso = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  await env.DB.prepare('UPDATE opportunity SET created_at = ? WHERE id = ?').bind(twoMonthsAgoIso, a).run();
  await env.DB.prepare('UPDATE opportunity SET last_meaningful_activity_at = ? WHERE id = ?')
    .bind(sixtyDaysAgoIso, c)
    .run();

  const detail = await call(`/api/v1/opportunities/${d}`, { headers: { Cookie: cookie } });
  const dRowVersion = ((await detail.json()) as { data: { rowVersion: number } }).data.rowVersion;
  const winResponse = await call(`/api/v1/opportunities/${d}/win`, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ rowVersion: dRowVersion, wonDate: new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10) }),
  });
  expect(winResponse.status).toBe(200);
  await env.DB.prepare('UPDATE opportunity SET won_date = ? WHERE id = ?').bind('2026-06-11', d).run();

  fixtureData = { orgName, ids: { a, b, c, d } };
  return fixtureData;
}

describe('slice-06 opportunity stats and list enrichment', () => {
  it('aggregates KPI cards with prev-month snapshot and five-bucket tracking strip', async () => {
    await fixture();
    const response = await call('/api/v1/opportunities/stats', {
      headers: { Cookie: await adminCookie() },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { data: Record<string, unknown> & {
      tracking: Array<{ label: string; count: number; amountCents: number; kind: string }>;
    } };
    const stats = payload.data;

    // Active = A + B + C (open/on_hold); D is won.
    expect(stats.activeCount).toBe(3);
    expect(stats.activeAmountCents).toBe(35000);
    // Only A existed before the Beijing month start.
    expect(stats.activeCountPrev).toBe(1);
    expect(stats.activeAmountCentsPrev).toBe(10000);
    // This month forecast = A only (B next month, D already won).
    expect(stats.monthExpectedCents).toBe(10000);
    expect(stats.monthExpectedCentsPrev).toBe(0);

    const byLabel = new Map(stats.tracking.map((bucket) => [bucket.label, bucket]));
    expect(byLabel.get('跟进中')).toMatchObject({ count: 1, amountCents: 10000, kind: 'tracking' });
    expect(byLabel.get('已报价')).toMatchObject({ count: 1, amountCents: 20000, kind: 'tracking' });
    expect(byLabel.get('等结果')).toMatchObject({ count: 0, amountCents: 0, kind: 'tracking' });
    expect(byLabel.get('其他')).toMatchObject({ count: 1, amountCents: 5000, kind: 'other' });
    expect(byLabel.get('已成交')).toMatchObject({ count: 1, amountCents: 30000, kind: 'won' });
    expect(byLabel.get('丢单')).toMatchObject({ count: 0, amountCents: 0, kind: 'lost' });
  });

  it('filters by source, sorts by expected close asc with nulls last, and returns display names', async () => {
    const data = await fixture();
    const cookie = await adminCookie();

    const outbound = await call('/api/v1/opportunities?source=outbound', { headers: { Cookie: cookie } });
    const outboundBody = (await outbound.json()) as { data: { total: number; items: Array<{ source: string }> } };
    expect(outboundBody.data.total).toBe(1);
    expect(outboundBody.data.items[0].source).toBe('outbound');

    const referral = await call('/api/v1/opportunities?source=referral', { headers: { Cookie: cookie } });
    const referralBody = (await referral.json()) as { data: { total: number } };
    expect(referralBody.data.total).toBe(1);

    const sorted = await call('/api/v1/opportunities?sort=expectedCloseAsc&pageSize=50&q=' + encodeURIComponent(data.orgName), {
      headers: { Cookie: cookie },
    });
    const sortedBody = (await sorted.json()) as { data: { items: Array<{ id: number; expectedCloseDate: string | null }> } };
    expect(sortedBody.data.items.map((item) => item.id)).toEqual([
      data.ids.a,
      data.ids.d,
      data.ids.b,
      data.ids.c,
    ]);

    const byOrg = await call(`/api/v1/opportunities?q=${encodeURIComponent(data.orgName)}&pageSize=50`, {
      headers: { Cookie: cookie },
    });
    const byOrgBody = (await byOrg.json()) as {
      data: {
        total: number;
        items: Array<{ organizationName: string; ownerName: string; primaryContactName: string | null }>;
      };
    };
    expect(byOrgBody.data.total).toBe(4);
    for (const item of byOrgBody.data.items) {
      expect(item.organizationName).toBe(data.orgName);
      expect(item.ownerName).toBe('统计管理员');
      expect(item.primaryContactName).toBeNull();
    }
  });
});
