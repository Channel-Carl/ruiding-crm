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
    body: JSON.stringify({ username: 'loop-root', displayName: '闭环管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'loop-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

async function json<T>(response: Response): Promise<T> {
  return response.json() as Promise<T>;
}

interface DraftFixture {
  cookie: string;
  orgId: number;
  productId: number;
  oppId: number;
  contractId: number;
  rowVersion: number;
}

async function draftContract(opts?: { withEndUser?: boolean; withItems?: boolean }): Promise<DraftFixture> {
  const cookie = await adminCookie();
  const stamp = `${Date.now()}-${Math.random()}`;
  const withEndUser = opts?.withEndUser ?? false;
  const withItems = opts?.withItems ?? true;

  const orgId = (
    (await json<{ data: { id: number } }>(
      await call('/api/v1/organization-units', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ type: 'university', name: `闭环大学-${stamp}` }),
      }),
    )).data.id
  );

  const productId = (
    (await json<{ data: { id: number } }>(
      await call('/api/v1/products', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          brand: `LB${stamp}`,
          model: `LM${stamp}`,
          name: '闭环产品',
          category: '测试',
        }),
      }),
    )).data.id
  );

  const oppId = (
    (await json<{ data: { id: number } }>(
      await call('/api/v1/opportunities', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ organizationUnitId: orgId, title: `闭环商机-${stamp}`, source: 'outbound' }),
      }),
    )).data.id
  );

  const created = await json<{ data: { id: number; rowVersion: number } }>(
    await call('/api/v1/contracts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ title: `闭环合同-${stamp}`, amountCents: 100000, opportunityIds: [oppId] }),
    }),
  );
  expect((await call(`/api/v1/contracts/${created.data.id}`, { headers: { Cookie: cookie } })).status).toBe(200);
  let rowVersion = created.data.rowVersion;
  const contractId = created.data.id;

  const parties = [
    { organizationUnitId: orgId, role: 'seller', nameSnapshot: '卖方' },
    { organizationUnitId: orgId, role: 'buyer', nameSnapshot: '买方' },
  ];
  if (withEndUser) {
    parties.push({ organizationUnitId: orgId, role: 'end_user', nameSnapshot: '最终用户' });
  }
  const partyRes = await call(`/api/v1/contracts/${contractId}/parties`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({ parties, rowVersion }),
  });
  expect(partyRes.status).toBe(200);
  rowVersion = (await json<{ data: { rowVersion: number } }>(partyRes)).data.rowVersion;

  if (withItems) {
    const items = await call(`/api/v1/contracts/${contractId}/items`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        items: [
          {
            seqNo: 1,
            productId,
            brandSnapshot: `LB${stamp}`,
            modelSnapshot: `LM${stamp}`,
            description: '主机一台',
            quantity: 1,
            unitPriceCents: 100000,
            warrantyMonths: 12,
            warrantyStartRule: 'installation',
          },
        ],
        rowVersion,
      }),
    });
    expect(items.status).toBe(200);
    rowVersion = (await json<{ data: { rowVersion: number } }>(items)).data.rowVersion;
  }

  const plan = await call(`/api/v1/contracts/${contractId}/payment-installments`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      items: [{ seqNo: 1, name: '全款', dueDate: '2026-12-31', amountCents: 100000 }],
      rowVersion,
    }),
  });
  expect(plan.status).toBe(200);
  const beforeSign = await json<{ data: { rowVersion: number } }>(
    await call(`/api/v1/contracts/${contractId}`, { headers: { Cookie: cookie } }),
  );
  rowVersion = beforeSign.data.rowVersion;

  return { cookie, orgId, productId, oppId, contractId, rowVersion };
}

describe('closed-loop fixes', () => {
  it('rejects sign when product lines exist without an end_user', async () => {
    const fx = await draftContract({ withEndUser: false, withItems: true });
    const sign = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-08-27', rowVersion: fx.rowVersion }),
    });
    expect(sign.status).toBe(409);
    expect((await json<{ error: { code: string } }>(sign)).error.code).toBe('CONTRACT_SIGN_INCOMPLETE');
  });

  it('sets current_blocker to 已成交 on win and on sign-with-win', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-${Math.random()}`;
    const orgId = (
      (await json<{ data: { id: number } }>(
        await call('/api/v1/organization-units', {
          method: 'POST',
          headers: { Cookie: cookie },
          body: JSON.stringify({ type: 'university', name: `成交大学-${stamp}` }),
        }),
      )).data.id
    );
    const created = await json<{ data: { id: number; rowVersion: number } }>(
      await call('/api/v1/opportunities', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ organizationUnitId: orgId, title: `成交商机-${stamp}`, source: 'outbound' }),
      }),
    );
    const won = await call(`/api/v1/opportunities/${created.data.id}/win`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: created.data.rowVersion, wonDate: '2026-08-27' }),
    });
    expect(won.status).toBe(200);
    expect((await json<{ data: { currentBlocker: string | null; status: string } }>(won)).data).toMatchObject({
      status: 'won',
      currentBlocker: '已成交',
    });

    const fx = await draftContract({ withEndUser: true, withItems: true });
    const sign = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-08-27', rowVersion: fx.rowVersion }),
    });
    expect(sign.status).toBe(200);
    const opp = await json<{ data: { status: string; currentBlocker: string | null } }>(
      await call(`/api/v1/opportunities/${fx.oppId}`, { headers: { Cookie: fx.cookie } }),
    );
    expect(opp.data).toMatchObject({ status: 'won', currentBlocker: '已成交' });
  });

  it('filters the contract list by opportunityId', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: false });
    const listed = await json<{ data: { items: Array<{ id: number }>; total: number } }>(
      await call(`/api/v1/contracts?opportunityId=${fx.oppId}`, { headers: { Cookie: fx.cookie } }),
    );
    expect(listed.data.items.some((row) => row.id === fx.contractId)).toBe(true);
    expect(listed.data.total).toBeGreaterThanOrEqual(1);

    const otherOpp = await json<{ data: { id: number } }>(
      await call('/api/v1/opportunities', {
        method: 'POST',
        headers: { Cookie: fx.cookie },
        body: JSON.stringify({
          organizationUnitId: fx.orgId,
          title: `无关商机-${Date.now()}`,
          source: 'outbound',
        }),
      }),
    );
    const empty = await json<{ data: { items: Array<{ id: number }>; total: number } }>(
      await call(`/api/v1/contracts?opportunityId=${otherOpp.data.id}`, { headers: { Cookie: fx.cookie } }),
    );
    expect(empty.data.items.some((row) => row.id === fx.contractId)).toBe(false);
  });

  it('blocks cancelling a signed installment that would unbalance the plan total', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: true });
    const sign = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-08-27', rowVersion: fx.rowVersion }),
    });
    expect(sign.status).toBe(200);

    const plan = await json<{ data: { items: Array<{ id: number; rowVersion: number }> } }>(
      await call(`/api/v1/contracts/${fx.contractId}/payment-installments`, { headers: { Cookie: fx.cookie } }),
    );
    const installment = plan.data.items[0];
    expect(installment).toBeDefined();
    const cancelled = await call(`/api/v1/payment-installments/${installment!.id}/cancel`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ rowVersion: installment!.rowVersion, reason: '测试取消' }),
    });
    expect(cancelled.status).toBe(409);
    expect((await json<{ error: { code: string } }>(cancelled)).error.code).toBe(
      'INSTALLMENT_PLAN_TOTAL_MISMATCH',
    );
  });

  it('rejects resolve from new and keeps scheduledAt when PATCH omits it', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-${Math.random()}`;
    const orgId = (
      (await json<{ data: { id: number } }>(
        await call('/api/v1/organization-units', {
          method: 'POST',
          headers: { Cookie: cookie },
          body: JSON.stringify({ type: 'university', name: `售后闭环-${stamp}` }),
        }),
      )).data.id
    );
    const assetId = (
      (await json<{ data: { id: number } }>(
        await call('/api/v1/assets', {
          method: 'POST',
          headers: { Cookie: cookie },
          body: JSON.stringify({
            sourceType: 'unknown',
            brand: `Loop-${stamp}`,
            model: 'LP-1',
            ownerOrganizationUnitId: orgId,
            installedOrganizationUnitId: orgId,
          }),
        }),
      )).data.id
    );

    const created = await json<{ data: { id: number; rowVersion: number; scheduledAt: string | null } }>(
      await call('/api/v1/service-cases', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          assetId,
          type: 'repair',
          subject: '闭环售后',
          problemDescription: '无法开机',
          scheduledAt: '2026-08-27T02:00:00.000Z',
        }),
      }),
    );
    expect(created.data.scheduledAt).toBe('2026-08-27T02:00:00.000Z');

    const blocked = await call(`/api/v1/service-cases/${created.data.id}/resolve`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ resolution: '换板', rowVersion: created.data.rowVersion }),
    });
    expect(blocked.status).toBe(409);
    expect((await json<{ error: { code: string } }>(blocked)).error.code).toBe(
      'SERVICE_STATUS_TRANSITION_INVALID',
    );

    const patched = await call(`/api/v1/service-cases/${created.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ subject: '闭环售后-改标题', rowVersion: created.data.rowVersion }),
    });
    expect(patched.status).toBe(200);
    const after = await json<{ data: { scheduledAt: string | null; subject: string; rowVersion: number } }>(patched);
    expect(after.data.subject).toBe('闭环售后-改标题');
    expect(after.data.scheduledAt).toBe('2026-08-27T02:00:00.000Z');

    const cleared = await call(`/api/v1/service-cases/${created.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ scheduledAt: null, rowVersion: after.data.rowVersion }),
    });
    expect(cleared.status).toBe(200);
    expect((await json<{ data: { scheduledAt: string | null } }>(cleared)).data.scheduledAt).toBeNull();
  });
});
