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

let adminCookieValue = '';

async function adminCookie(): Promise<string> {
  if (adminCookieValue) return adminCookieValue;
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'svc-root',
      displayName: '售后管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'svc-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

async function fixture(): Promise<{ orgId: number; assetId: number; contactId: number }> {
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
  const contactResponse = await call('/api/v1/contacts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      name: `售后联系人-${stamp}`,
      affiliation: { organizationUnitId: orgId },
    }),
  });
  expect(contactResponse.status).toBe(201);
  const contactId = ((await contactResponse.json()) as { data: { id: number } }).data.id;
  return { orgId, assetId, contactId };
}

async function contractAsset(
  orgId: number,
  suffix: string,
): Promise<{ contractId: number; assetId: number; contractNo: string }> {
  const cookie = await adminCookie();
  const account = await env.DB.prepare('SELECT id FROM account WHERE username = ?')
    .bind('svc-root')
    .first<{ id: number }>();
  const now = new Date().toISOString();
  const digits = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);
  const contractNo = `RD${digits}`;
  const inserted = await env.DB.prepare(
    `INSERT INTO contract (
       contract_no, title, status, sign_date, amount_cents, owner_account_id,
       created_by_account_id, created_at, updated_at
     ) VALUES (?, ?, 'signed', '2026-09-03', 10000, ?, ?, ?, ?)`,
  )
    .bind(contractNo, `跨合同-${suffix}`, account!.id, account!.id, now, now)
    .run();
  const contractId = Number(inserted.meta.last_row_id);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO contract_party (
         contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at
       ) VALUES (?, ?, 'buyer', ?, ?, ?)`,
    ).bind(contractId, orgId, `甲方-${suffix}`, now, now),
    env.DB.prepare(
      `INSERT INTO contract_party (
         contract_id, organization_unit_id, role, name_snapshot, created_at, updated_at
       ) VALUES (?, ?, 'end_user', ?, ?, ?)`,
    ).bind(contractId, orgId, `使用者-${suffix}`, now, now),
  ]);
  const item = await env.DB.prepare(
    `INSERT INTO contract_item (
       contract_id, seq_no, brand_snapshot, model_snapshot, description, quantity,
       unit_price_cents, amount_cents, created_at, updated_at
     ) VALUES (?, 1, ?, ?, ?, 1, 10000, 10000, ?, ?)`,
  )
    .bind(contractId, `Brand-${suffix}`, `Model-${suffix}`, `设备-${suffix}`, now, now)
    .run();
  const assetResponse = await call('/api/v1/assets', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      sourceType: 'our_contract',
      contractItemId: Number(item.meta.last_row_id),
      brand: `Brand-${suffix}`,
      model: `Model-${suffix}`,
      serialNo: `SN-${suffix}-${digits}`,
      ownerOrganizationUnitId: orgId,
      installedOrganizationUnitId: orgId,
    }),
  });
  expect(assetResponse.status).toBe(201);
  const assetId = ((await assetResponse.json()) as { data: { id: number } }).data.id;
  return { contractId, assetId, contractNo };
}

describe('slice-4 service case module', () => {
  it('creates and adjusts a cross-contract multi-device service case with stable filters', async () => {
    const { orgId, contactId } = await fixture();
    const cookie = await adminCookie();
    const first = await contractAsset(orgId, 'A');
    const second = await contractAsset(orgId, 'B');

    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
        assetIds: [first.assetId, second.assetId],
        type: 'training',
        subject: '跨合同培训',
        problemDescription: '联合培训两台设备',
        isOnline: false,
        scheduledAt: '2026-09-08T01:00:00.000Z',
      }),
    });
    expect(created.status).toBe(201);
    const body = (await created.json()) as {
      data: {
        id: number;
        assetId: number;
        assets: Array<{ assetId: number }>;
        contracts: Array<{ contractId: number; contractNo: string }>;
        rowVersion: number;
      };
    };
    expect(body.data.assetId).toBe(first.assetId);
    expect(body.data.assets.map((item) => item.assetId)).toEqual([first.assetId, second.assetId]);
    expect(body.data.contracts.map((item) => item.contractNo)).toEqual([
      first.contractNo,
      second.contractNo,
    ]);
    const links = await env.DB.prepare(
      'SELECT asset_id, seq_no FROM service_case_asset WHERE service_case_id = ? ORDER BY seq_no',
    )
      .bind(body.data.id)
      .all<{ asset_id: number; seq_no: number }>();
    expect(links.results).toEqual([
      { asset_id: first.assetId, seq_no: 1 },
      { asset_id: second.assetId, seq_no: 2 },
    ]);
    await expect(
      env.DB.prepare(
        `INSERT INTO service_case_asset (service_case_id, asset_id, seq_no, created_at)
         VALUES (?, ?, 3, ?)`,
      )
        .bind(body.data.id, first.assetId, new Date().toISOString())
        .run(),
    ).rejects.toThrow();
    await expect(
      env.DB.prepare(
        `INSERT INTO service_case_asset (service_case_id, asset_id, seq_no, created_at)
         VALUES (?, ?, 0, ?)`,
      )
        .bind(body.data.id, 999999999, new Date().toISOString())
        .run(),
    ).rejects.toThrow();
    await expect(
      env.DB.prepare(
        `INSERT INTO service_case_asset (service_case_id, asset_id, seq_no, created_at)
         VALUES (?, ?, 3, ?)`,
      )
        .bind(body.data.id, 999999999, new Date().toISOString())
        .run(),
    ).rejects.toThrow();

    for (const contractId of [first.contractId, second.contractId]) {
      const filtered = await call(`/api/v1/service-cases?contractId=${contractId}`, {
        headers: { Cookie: cookie },
      });
      expect(filtered.status).toBe(200);
      const filteredBody = (await filtered.json()) as { data: { items: Array<{ id: number }> } };
      expect(filteredBody.data.items.some((item) => item.id === body.data.id)).toBe(true);
    }

    const updated = await call(`/api/v1/service-cases/${body.data.id}/assets`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ assetIds: [second.assetId], rowVersion: body.data.rowVersion }),
    });
    expect(updated.status).toBe(200);
    const updatedBody = (await updated.json()) as {
      data: { assetId: number; assets: Array<{ assetId: number }>; rowVersion: number };
    };
    expect(updatedBody.data.assetId).toBe(second.assetId);
    expect(updatedBody.data.assets).toHaveLength(1);

    const stale = await call(`/api/v1/service-cases/${body.data.id}/assets`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ assetIds: [first.assetId], rowVersion: body.data.rowVersion }),
    });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { error: { code: string } }).error.code).toBe('STALE_WRITE');
  });

  it('4C01/4C02: create with SV number and valid status transitions', async () => {
    const { assetId, contactId } = await fixture();
    const cookie = await adminCookie();

    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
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
    const { assetId, contactId } = await fixture();
    const cookie = await adminCookie();

    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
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
    const resolvedData = (await resolved.json()) as {
      data: { status: string; rowVersion: number };
    };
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
    expect(((await immutablePatch.json()) as { error: { code: string } }).error.code).toBe(
      'SERVICE_CLOSED_IMMUTABLE',
    );

    const cancelCase = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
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
    expect(((await cancelled.json()) as { data: { status: string } }).data.status).toBe(
      'cancelled',
    );
  });

  it('4C03/4C04/4C05: follow-up, actions with task, parts and void', async () => {
    const { assetId, contactId } = await fixture();
    const cookie = await adminCookie();

    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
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
    const refreshed = await call(`/api/v1/service-cases/${caseData.data.id}`, {
      headers: { Cookie: cookie },
    });
    rowVersion = ((await refreshed.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const action = await call(`/api/v1/service-cases/${caseData.data.id}/actions`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion,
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
    const afterAction = await call(`/api/v1/service-cases/${caseData.data.id}`, {
      headers: { Cookie: cookie },
    });
    rowVersion = ((await afterAction.json()) as { data: { rowVersion: number } }).data.rowVersion;

    // One follow-up task comes from case creation ("售后：…") plus the action's task.
    const tasks = await env.DB.prepare('SELECT title FROM task WHERE service_case_id = ?')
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
      body: JSON.stringify({ rowVersion, reason: '记录重复' }),
    });
    expect(voided.status).toBe(200);
    const voidBody = (await voided.json()) as {
      data: { items: Array<{ voidedAt: string | null }> };
    };
    expect(voidBody.data.items[0]?.voidedAt).not.toBeNull();
    const afterVoid = await call(`/api/v1/service-cases/${caseData.data.id}`, {
      headers: { Cookie: cookie },
    });
    rowVersion = ((await afterVoid.json()) as { data: { rowVersion: number } }).data.rowVersion;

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
    const followBody = (await followUp.json()) as {
      data: { relatedCaseId: number; status: string };
    };
    expect(followBody.data.relatedCaseId).toBe(caseData.data.id);
    expect(followBody.data.status).toBe('new');

    const partAfterClose = await call(`/api/v1/service-cases/${caseData.data.id}/parts`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ partName: '越权配件', quantity: 1, unitPriceCents: 100 }),
    });
    expect(partAfterClose.status).toBe(409);
    expect(((await partAfterClose.json()) as { error: { code: string } }).error.code).toBe(
      'SERVICE_CLOSED_IMMUTABLE',
    );
  });

  it('archives and restores a service case with a reason, audit trail, and list filtering', async () => {
    const { assetId, contactId } = await fixture();
    const cookie = await adminCookie();
    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
        assetId,
        type: 'inspection',
        subject: '归档售后测试',
        problemDescription: '已完成的历史检查记录',
      }),
    });
    expect(created.status).toBe(201);
    const serviceCase = (await created.json()) as { data: { id: number; rowVersion: number } };

    const archived = await call(`/api/v1/service-cases/${serviceCase.data.id}/archive`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: serviceCase.data.rowVersion, reason: '历史记录整理' }),
    });
    expect(archived.status).toBe(200);
    const archivedData = (await archived.json()) as {
      data: { archivedAt: string | null; rowVersion: number };
    };
    expect(archivedData.data.archivedAt).not.toBeNull();

    const activeList = await call('/api/v1/service-cases', { headers: { Cookie: cookie } });
    const activeItems = (await activeList.json()) as { data: { items: Array<{ id: number }> } };
    expect(activeItems.data.items.some((item) => item.id === serviceCase.data.id)).toBe(false);

    const archivedList = await call('/api/v1/service-cases?archived=true', {
      headers: { Cookie: cookie },
    });
    const archivedItems = (await archivedList.json()) as { data: { items: Array<{ id: number }> } };
    expect(archivedItems.data.items.some((item) => item.id === serviceCase.data.id)).toBe(true);

    const restored = await call(`/api/v1/service-cases/${serviceCase.data.id}/restore`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion: archivedData.data.rowVersion,
        reason: '仍需保留在售后台账',
      }),
    });
    expect(restored.status).toBe(200);
    expect(
      ((await restored.json()) as { data: { archivedAt: string | null } }).data.archivedAt,
    ).toBeNull();

    const audit = await env.DB.prepare(
      `SELECT action FROM audit_log WHERE entity_type = 'service_case' AND entity_id = ? ORDER BY id`,
    )
      .bind(serviceCase.data.id)
      .all<{ action: string }>();
    expect(audit.results.map((row) => row.action)).toEqual(
      expect.arrayContaining(['service_case.archive', 'service_case.restore']),
    );
  });

  it('U-03: scheduled date filters accept Beijing UTC bounds and return matching rows', async () => {
    const { assetId, contactId } = await fixture();
    const cookie = await adminCookie();
    const scheduledAt = '2026-09-08T06:00:00.000Z';

    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
        assetId,
        type: 'repair',
        subject: '日期筛选回归',
        scheduledAt,
      }),
    });
    expect(created.status).toBe(201);
    const caseId = ((await created.json()) as { data: { id: number } }).data.id;

    const filtered = await call(
      '/api/v1/service-cases?scheduledFrom=2026-09-07T16:00:00.000Z&scheduledTo=2026-09-08T16:00:00.000Z',
      { headers: { Cookie: cookie } },
    );
    expect(filtered.status).toBe(200);
    const body = (await filtered.json()) as { data: { items: Array<{ id: number }> } };
    expect(body.data.items.some((item) => item.id === caseId)).toBe(true);

    const outside = await call(
      '/api/v1/service-cases?scheduledFrom=2026-09-08T16:00:00.000Z&scheduledTo=2026-09-09T16:00:00.000Z',
      { headers: { Cookie: cookie } },
    );
    expect(outside.status).toBe(200);
    const outsideBody = (await outside.json()) as { data: { items: Array<{ id: number }> } };
    expect(outsideBody.data.items.some((item) => item.id === caseId)).toBe(false);
  });

  it('U-03: Beijing same-day scheduling conflict covers midnight Beijing appointments', async () => {
    const { assetId, contactId } = await fixture();
    const cookie = await adminCookie();

    const first = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
        assetId,
        type: 'repair',
        subject: '北京凌晨预约',
        scheduledAt: '2026-09-07T16:30:00.000Z',
      }),
    });
    expect(first.status).toBe(201);

    const second = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
        assetId,
        type: 'repair',
        subject: '北京深夜预约',
        scheduledAt: '2026-09-08T15:30:00.000Z',
      }),
    });
    expect(second.status).toBe(201);
    const secondBody = (await second.json()) as { data: { schedulingWarnings?: string[] } };
    expect(secondBody.data.schedulingWarnings?.length).toBeGreaterThan(0);
  });

  it('U-11: service action create/void require parent rowVersion and reject stale writes', async () => {
    const { assetId, contactId } = await fixture();
    const cookie = await adminCookie();

    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
        assetId,
        type: 'repair',
        subject: '并发守卫回归',
        problemDescription: '测试',
      }),
    });
    const caseData = (await created.json()) as { data: { id: number; rowVersion: number } };
    let rowVersion = caseData.data.rowVersion;

    const moved = await call(`/api/v1/service-cases/${caseData.data.id}/change-status`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ toStatus: 'in_progress', rowVersion }),
    });
    rowVersion = ((await moved.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const stale = await call(`/api/v1/service-cases/${caseData.data.id}/actions`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion: rowVersion - 1,
        actionAt: '2026-08-24T10:00:00.000Z',
        actionType: 'note',
        description: '旧版本',
      }),
    });
    expect(stale.status).toBe(409);

    const action = await call(`/api/v1/service-cases/${caseData.data.id}/actions`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion,
        actionAt: '2026-08-24T11:00:00.000Z',
        actionType: 'note',
        description: '有效记录',
      }),
    });
    expect(action.status).toBe(201);
    const _actionId = ((await action.json()) as { data: { items: Array<{ id: number }> } }).data
      .items[0]?.id;
    const refreshed = await call(`/api/v1/service-cases/${caseData.data.id}`, {
      headers: { Cookie: cookie },
    });
    rowVersion = ((await refreshed.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const cancelled = await call(`/api/v1/service-cases/${caseData.data.id}/cancel`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ reason: '测试取消', rowVersion }),
    });
    expect(cancelled.status).toBe(200);
    rowVersion = ((await cancelled.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const afterClose = await call(`/api/v1/service-cases/${caseData.data.id}/actions`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        rowVersion,
        actionAt: '2026-08-24T12:00:00.000Z',
        actionType: 'note',
        description: '结案后插入',
      }),
    });
    expect(afterClose.status).toBe(409);
    expect(((await afterClose.json()) as { error: { code: string } }).error.code).toBe(
      'SERVICE_CLOSED_IMMUTABLE',
    );
  });

  it('returns service overview cards from one aggregate endpoint', async () => {
    const cookie = await adminCookie();
    const response = await call('/api/v1/service-cases/stats', { headers: { Cookie: cookie } });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { all: number; open: number; today: number; week: number; weekLabel: string };
    };
    expect(body.data.all).toBeGreaterThanOrEqual(body.data.open);
    expect(body.data.today).toBeGreaterThanOrEqual(0);
    expect(body.data.week).toBeGreaterThanOrEqual(0);
    expect(body.data.weekLabel).toMatch(/^\d{2}\/\d{2} - \d{2}\/\d{2}$/);
  });

  it('creates a legacy service case without a system contract and auto-creates the device', async () => {
    const { orgId, contactId } = await fixture();
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-${Math.random()}`;
    const productResponse = await call('/api/v1/products', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        brand: `LegacyBrand-${stamp}`,
        model: `LegacyModel-${stamp}`,
        name: `历史设备-${stamp}`,
        category: 'instrument',
        inventoryMode: 'serial',
      }),
    });
    expect(productResponse.status).toBe(201);
    const product = (
      (await productResponse.json()) as {
        data: { id: number; brand: string; model: string };
      }
    ).data;

    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
        newDevice: {
          productId: product.id,
          serialNo: `SN-LEGACY-${stamp}`,
          customerOrganizationUnitId: orgId,
        },
        legacyContractNo: '2025-HT-001',
        type: 'repair',
        subject: '老合同设备维修',
        problemDescription: '2025 年合同未录入系统，设备无法开机',
      }),
    });
    expect(created.status).toBe(201);
    const body = (await created.json()) as {
      data: {
        id: number;
        assetId: number;
        legacyContractNo: string | null;
        rowVersion: number;
        assets: Array<{ assetId: number; brand: string; model: string; serialNo: string | null }>;
        contracts: Array<{ contractId: number }>;
      };
    };
    expect(body.data.legacyContractNo).toBe('2025-HT-001');
    expect(body.data.contracts).toEqual([]);
    expect(body.data.assets).toHaveLength(1);
    expect(body.data.assets[0]).toMatchObject({
      assetId: body.data.assetId,
      brand: product.brand,
      model: product.model,
      serialNo: `SN-LEGACY-${stamp}`,
    });

    const asset = await env.DB.prepare(
      `SELECT source_type, product_id, owner_organization_unit_id, installed_organization_unit_id
       FROM asset WHERE id = ?`,
    )
      .bind(body.data.assetId)
      .first<{
        source_type: string;
        product_id: number;
        owner_organization_unit_id: number;
        installed_organization_unit_id: number;
      }>();
    expect(asset).toEqual({
      source_type: 'customer_reported',
      product_id: product.id,
      owner_organization_unit_id: orgId,
      installed_organization_unit_id: orgId,
    });

    const link = await env.DB.prepare(
      'SELECT asset_id, seq_no FROM service_case_asset WHERE service_case_id = ?',
    )
      .bind(body.data.id)
      .all<{ asset_id: number; seq_no: number }>();
    expect(link.results).toEqual([{ asset_id: body.data.assetId, seq_no: 1 }]);

    const task = await env.DB.prepare(
      'SELECT title, service_case_id FROM task WHERE service_case_id = ?',
    )
      .bind(body.data.id)
      .first<{ title: string; service_case_id: number }>();
    expect(task).toEqual({ title: '售后：老合同设备维修', service_case_id: body.data.id });

    const audits = await env.DB.prepare(
      `SELECT action FROM audit_log
       WHERE action IN ('asset.create','service_case.create') AND request_id IS NOT NULL
       ORDER BY id DESC LIMIT 2`,
    ).all<{ action: string }>();
    expect(audits.results.map((row) => row.action).sort()).toEqual([
      'asset.create',
      'service_case.create',
    ]);

    const patched = await call(`/api/v1/service-cases/${body.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ legacyContractNo: '2025-HT-002', rowVersion: body.data.rowVersion }),
    });
    expect(patched.status).toBe(200);
    expect(
      ((await patched.json()) as { data: { legacyContractNo: string | null } }).data
        .legacyContractNo,
    ).toBe('2025-HT-002');

    const search = await call('/api/v1/service-cases?q=2025-HT-002', {
      headers: { Cookie: cookie },
    });
    expect(search.status).toBe(200);
    expect(
      ((await search.json()) as { data: { items: Array<{ id: number }> } }).data.items.some(
        (item) => item.id === body.data.id,
      ),
    ).toBe(true);

    const missingDevice = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ type: 'repair', subject: '缺少设备' }),
    });
    expect(missingDevice.status).toBe(422);

    const mixedDevice = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
        newDevice: { productId: product.id, customerOrganizationUnitId: orgId },
        assetId: body.data.assetId,
        type: 'repair',
      }),
    });
    expect(mixedDevice.status).toBe(422);
  });

  it('reads and searches the no-contract customer, and corrects it with asset permissions, audit and versions', async () => {
    const { orgId, assetId, contactId } = await fixture();
    const { orgId: correctedOrgId } = await fixture();
    const cookie = await adminCookie();
    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
        assetId,
        type: 'repair',
        subject: '补录客户',
      }),
    });
    expect(created.status).toBe(201);
    const service = (
      (await created.json()) as {
        data: {
          id: number;
          assets: Array<{ customerOrganizationUnitId: number; customerName: string }>;
        };
      }
    ).data;
    const originalName = (await env.DB.prepare('SELECT name FROM organization_unit WHERE id=?')
      .bind(orgId)
      .first<{ name: string }>())!.name;
    const correctedName = (await env.DB.prepare('SELECT name FROM organization_unit WHERE id=?')
      .bind(correctedOrgId)
      .first<{ name: string }>())!.name;
    expect(service.assets[0]).toMatchObject({
      customerOrganizationUnitId: orgId,
      customerName: originalName,
    });
    const patch = (data: Record<string, unknown>, authenticated = true) =>
      call(`/api/v1/assets/${assetId}`, {
        method: 'PATCH',
        headers: authenticated ? { Cookie: cookie } : {},
        body: JSON.stringify(data),
      });
    expect(
      (
        await patch(
          {
            ownerOrganizationUnitId: correctedOrgId,
            installedOrganizationUnitId: correctedOrgId,
            rowVersion: 1,
          },
          false,
        )
      ).status,
    ).toBe(401);
    const updated = await patch({
      ownerOrganizationUnitId: correctedOrgId,
      installedOrganizationUnitId: correctedOrgId,
      rowVersion: 1,
    });
    expect(updated.status).toBe(200);
    const updatedAsset = ((await updated.json()) as { data: { rowVersion: number } }).data;
    const stale = await patch({
      ownerOrganizationUnitId: orgId,
      installedOrganizationUnitId: orgId,
      rowVersion: 1,
    });
    expect(stale.status).toBe(409);
    const invalid = await patch({
      ownerOrganizationUnitId: 99999999,
      installedOrganizationUnitId: 99999999,
      rowVersion: updatedAsset.rowVersion,
    });
    expect(invalid.status).toBe(422);
    for (const path of [
      `/api/v1/service-cases/${service.id}`,
      `/api/v1/service-cases?q=${encodeURIComponent(correctedName)}`,
    ]) {
      const res = await call(path, { headers: { Cookie: cookie } });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        data: { assets?: unknown[]; items?: Array<{ id: number; assets: unknown[] }> };
      };
      const assets = body.data.assets ?? body.data.items!.find((x) => x.id === service.id)!.assets;
      expect(assets[0]).toMatchObject({
        customerOrganizationUnitId: correctedOrgId,
        customerName: correctedName,
      });
    }
    const options = await call(
      `/api/v1/service-cases/asset-options?q=${encodeURIComponent(correctedName)}`,
      { headers: { Cookie: cookie } },
    );
    expect(
      (
        (await options.json()) as {
          data: { items: Array<{ assetId: number; customerName: string }> };
        }
      ).data.items,
    ).toContainEqual(expect.objectContaining({ assetId, customerName: correctedName }));
    const stored = await env.DB.prepare(
      'SELECT owner_organization_unit_id, installed_organization_unit_id FROM asset WHERE id=?',
    )
      .bind(assetId)
      .first();
    expect(stored).toEqual({
      owner_organization_unit_id: correctedOrgId,
      installed_organization_unit_id: correctedOrgId,
    });
    const audit = await env.DB.prepare(
      "SELECT before_json, after_json FROM audit_log WHERE entity_type='asset' AND entity_id=? AND action='asset.patch' ORDER BY id DESC LIMIT 1",
    )
      .bind(String(assetId))
      .first<{ before_json: string; after_json: string }>();
    expect(JSON.parse(audit!.before_json)).toMatchObject({ ownerOrganizationUnitId: orgId });
    expect(JSON.parse(audit!.after_json)).toMatchObject({
      ownerOrganizationUnitId: correctedOrgId,
    });
    const linked = await contractAsset(orgId, 'customer-correction');
    const blocked = await call(`/api/v1/assets/${linked.assetId}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ ownerOrganizationUnitId: correctedOrgId, rowVersion: 1 }),
    });
    expect(blocked.status).toBe(422);
  });

  it('round4: closing a repair case writes the asset service summary and defaults undecided charge to free service', async () => {
    const { assetId, contactId } = await fixture();
    const cookie = await adminCookie();

    const created = await call('/api/v1/service-cases', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        reportedByContactId: contactId,
        assetId,
        type: 'repair',
        subject: '结案回写',
        problemDescription: '电机异响',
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

    // 费用类型仍为 undecided 时按免费服务收口，不再阻断结案。
    const resolved = await call(`/api/v1/service-cases/${caseData.data.id}/resolve`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ resolution: '更换轴承', rowVersion }),
    });
    expect(resolved.status).toBe(200);
    rowVersion = ((await resolved.json()) as { data: { rowVersion: number } }).data.rowVersion;

    const chargeRow = await env.DB.prepare('SELECT charge_type FROM service_case WHERE id = ?')
      .bind(caseData.data.id)
      .first<{ charge_type: string }>();
    expect(chargeRow?.charge_type).toBe('free_service');

    const closed = await call(`/api/v1/service-cases/${caseData.data.id}/close`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ confirmedComplete: true, rowVersion }),
    });
    expect(closed.status).toBe(200);

    const asset = await env.DB.prepare('SELECT last_service_date FROM asset WHERE id = ?')
      .bind(assetId)
      .first<{ last_service_date: string | null }>();
    expect(asset?.last_service_date).not.toBeNull();
    const history = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM asset_history WHERE asset_id = ? AND event_type = 'service_summary'",
    )
      .bind(assetId)
      .first<{ count: number }>();
    expect(history?.count).toBe(1);
  });
});
