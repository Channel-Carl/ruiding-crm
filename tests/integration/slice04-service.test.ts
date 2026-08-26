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
    body: JSON.stringify({ username: 'svc-root', displayName: '售后管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'svc-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

async function fixture(): Promise<{ orgId: number; assetId: number }> {
  const cookie = await adminCookie();
  const stamp = `${Date.now()}-${Math.random()}`;

  const orgResponse = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ type: 'university', name: `售后大学-${stamp}` }),
  });
  const orgId = ((await orgResponse.json()) as { data: { id: number } }).data.id;

  const assetResponse = await call('/api/v1/assets', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      sourceType: 'unknown',
      brand: `SvcBrand-${stamp}`,
      model: 'SV-1',
      ownerOrganizationUnitId: orgId,
      installedOrganizationUnitId: orgId,
    }),
  });
  expect(assetResponse.status).toBe(201);
  const assetId = ((await assetResponse.json()) as { data: { id: number } }).data.id;
  return { orgId, assetId };
}

describe('slice-4 service case module', () => {
  it('4C01/4C02: create with SV number and valid status transitions', async () => {
    const { assetId } = await fixture();
    const cookie = await adminCookie();

    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        assetId,
        type: 'repair',
        subject: '无法开机',
        problemDescription: '按电源键无反应',
      }),
    });
    expect(created.status).toBe(201);
    const caseData = (await created.json()) as {
      data: { id: number; caseNo: string; status: string; rowVersion: number };
    };
    expect(caseData.data.caseNo).toMatch(/^SV\d{9}$/);
    expect(caseData.data.status).toBe('new');

    const diagnosing = await call(`/api/v1/service-cases/${caseData.data.id}/change-status`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ toStatus: 'diagnosing', rowVersion: caseData.data.rowVersion }),
    });
    expect(diagnosing.status).toBe(200);
    const diagData = (await diagnosing.json()) as { data: { status: string; rowVersion: number } };

    const inProgress = await call(`/api/v1/service-cases/${caseData.data.id}/change-status`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ toStatus: 'in_progress', rowVersion: diagData.data.rowVersion }),
    });
    expect(inProgress.status).toBe(200);
    const progressData = (await inProgress.json()) as { data: { rowVersion: number } };

    const illegalClose = await call(`/api/v1/service-cases/${caseData.data.id}/close`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ confirmedComplete: true, rowVersion: progressData.data.rowVersion }),
    });
    expect(illegalClose.status).toBe(409);
    expect(((await illegalClose.json()) as { error: { code: string } }).error.code).toBe(
      'SERVICE_STATUS_TRANSITION_INVALID',
    );
  });

  it('4C02/4C06: resolve, close, cancel and closed immutability', async () => {
    const { assetId } = await fixture();
    const cookie = await adminCookie();

    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        assetId,
        type: 'repair',
        subject: '结案测试',
        problemDescription: '测试结案流程',
      }),
    });
    const caseData = (await created.json()) as { data: { id: number; rowVersion: number } };

    let rowVersion = caseData.data.rowVersion;
    for (const status of ['diagnosing', 'in_progress'] as const) {
      const moved = await call(`/api/v1/service-cases/${caseData.data.id}/change-status`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ toStatus: status, rowVersion }),
      });
      expect(moved.status).toBe(200);
      rowVersion = ((await moved.json()) as { data: { rowVersion: number } }).data.rowVersion;
    }

    const chargePatch = await call(`/api/v1/service-cases/${caseData.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ chargeType: 'warranty', rowVersion }),
    });
    expect(chargePatch.status).toBe(200);
    rowVersion = ((await chargePatch.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const resolved = await call(`/api/v1/service-cases/${caseData.data.id}/resolve`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ resolution: '更换电源模块', rowVersion }),
    });
    expect(resolved.status).toBe(200);
    const resolvedData = (await resolved.json()) as { data: { status: string; rowVersion: number } };
    expect(resolvedData.data.status).toBe('resolved');
    rowVersion = resolvedData.data.rowVersion;

    const closed = await call(`/api/v1/service-cases/${caseData.data.id}/close`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ confirmedComplete: true, rowVersion }),
    });
    expect(closed.status).toBe(200);
    const closedData = (await closed.json()) as { data: { status: string; rowVersion: number } };
    expect(closedData.data.status).toBe('closed');

    const immutablePatch = await call(`/api/v1/service-cases/${caseData.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ subject: '试图修改', rowVersion: closedData.data.rowVersion }),
    });
    expect(immutablePatch.status).toBe(409);
    expect(((await immutablePatch.json()) as { error: { code: string } }).error.code).toBe('SERVICE_CLOSED_IMMUTABLE');

    const cancelCase = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        assetId,
        type: 'maintenance',
        subject: '取消测试',
        problemDescription: '误报',
      }),
    });
    const cancelData = (await cancelCase.json()) as { data: { id: number; rowVersion: number } };
    const cancelled = await call(`/api/v1/service-cases/${cancelData.data.id}/cancel`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ reason: '客户误报', rowVersion: cancelData.data.rowVersion }),
    });
    expect(cancelled.status).toBe(200);
    expect(((await cancelled.json()) as { data: { status: string } }).data.status).toBe('cancelled');
  });

  it('4C03/4C04/4C05: follow-up, actions with task, parts and void', async () => {
    const { assetId } = await fixture();
    const cookie = await adminCookie();

    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        assetId,
        type: 'repair',
        subject: '复发测试',
        problemDescription: '首次故障',
      }),
    });
    const caseData = (await created.json()) as { data: { id: number; rowVersion: number } };
    let rowVersion = caseData.data.rowVersion;

    for (const status of ['diagnosing', 'in_progress'] as const) {
      const moved = await call(`/api/v1/service-cases/${caseData.data.id}/change-status`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ toStatus: status, rowVersion }),
      });
      rowVersion = ((await moved.json()) as { data: { rowVersion: number } }).data.rowVersion;
    }

    await call(`/api/v1/service-cases/${caseData.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ chargeType: 'paid', actualFeeCents: 50000, rowVersion }),
    });
    const refreshed = await call(`/api/v1/service-cases/${caseData.data.id}`, { headers: { Cookie: cookie } });
    rowVersion = ((await refreshed.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const action = await call(`/api/v1/service-cases/${caseData.data.id}/actions`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        actionAt: '2026-08-24T10:00:00.000Z',
        actionType: 'onsite',
        description: '现场检查电源',
        createTask: {
          title: '回访客户确认',
          dueAt: '2026-08-26T09:00:00.000Z',
        },
      }),
    });
    expect(action.status).toBe(201);
    const actionsBody = (await action.json()) as { data: { items: Array<{ id: number }> } };
    const actionId = actionsBody.data.items[0]?.id;
    expect(actionId).toBeTruthy();

    // One follow-up task comes from case creation ("售后：…") plus the action's task.
    const tasks = await env.DB
      .prepare('SELECT title FROM task WHERE service_case_id = ?')
      .bind(caseData.data.id)
      .all<{ title: string }>();
    expect(tasks.results.length).toBe(2);
    expect(tasks.results.some((row) => row.title === '回访客户确认')).toBe(true);

    const part = await call(`/api/v1/service-cases/${caseData.data.id}/parts`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ partName: '电源模块', quantity: 1, unitPriceCents: 50000 }),
    });
    expect(part.status).toBe(201);
    const partsBody = (await part.json()) as { data: { items: Array<{ amountCents: number }> } };
    expect(partsBody.data.items[0]?.amountCents).toBe(50000);

    const voided = await call(`/api/v1/service-actions/${actionId}/void`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ reason: '记录重复' }),
    });
    expect(voided.status).toBe(200);
    const voidBody = (await voided.json()) as { data: { items: Array<{ voidedAt: string | null }> } };
    expect(voidBody.data.items[0]?.voidedAt).not.toBeNull();

    const resolved = await call(`/api/v1/service-cases/${caseData.data.id}/resolve`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ resolution: '更换电源', rowVersion }),
    });
    expect(resolved.status).toBe(200);
    rowVersion = ((await resolved.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const closed = await call(`/api/v1/service-cases/${caseData.data.id}/close`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ confirmedComplete: true, rowVersion }),
    });
    expect(closed.status).toBe(200);

    const followUp = await call(`/api/v1/service-cases/${caseData.data.id}/create-follow-up`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        subject: '复发故障',
        problemDescription: '结案后再次出现',
        rowVersion: ((await closed.json()) as { data: { rowVersion: number } }).data.rowVersion,
      }),
    });
    expect(followUp.status).toBe(201);
    const followBody = (await followUp.json()) as { data: { relatedCaseId: number; status: string } };
    expect(followBody.data.relatedCaseId).toBe(caseData.data.id);
    expect(followBody.data.status).toBe('new');

    const partAfterClose = await call(`/api/v1/service-cases/${caseData.data.id}/parts`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ partName: '越权配件', quantity: 1, unitPriceCents: 100 }),
    });
    expect(partAfterClose.status).toBe(409);
    expect(((await partAfterClose.json()) as { error: { code: string } }).error.code).toBe('SERVICE_CLOSED_IMMUTABLE');
  });
});
