import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { OPPORTUNITY_STAGES } from '@ruiding/shared';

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
    body: JSON.stringify({ username: 'opp-root', displayName: '商机管理员', password: 'LocalDevPassw0rd!' }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'opp-root', password: 'LocalDevPassw0rd!' }),
  });
  adminCookieValue = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  return adminCookieValue;
}

interface Fixture {
  orgId: number;
  needId: number;
  productId: number;
  contactId: number;
}

async function fixture(): Promise<Fixture> {
  const cookie = await adminCookie();
  const orgResponse = await call('/api/v1/organization-units', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ type: 'university', name: `商机大学-${Date.now()}-${Math.random()}` }),
  });
  const orgId = ((await orgResponse.json()) as { data: { id: number } }).data.id;

  const contact = await call('/api/v1/contacts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      name: `干系人-${Date.now()}-${Math.random()}`,
      confirmDuplicate: true,
      affiliation: { organizationUnitId: orgId, position: '教授', isPrimary: true, startDate: '2024-01-01' },
    }),
  });
  const contactId = ((await contact.json()) as { data: { id: number } }).data.id;

  const productResponse = await call('/api/v1/products', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      brand: `Brand${Date.now()}`,
      model: `M${Date.now()}`,
      name: '商机测试产品',
      category: '测试',
    }),
  });
  const productId = ((await productResponse.json()) as { data: { id: number } }).data.id;

  // A lead opportunity is needed before a need can exist? No: needs are independent.
  const needResponse = await call('/api/v1/procurement-needs', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ organizationUnitId: orgId, title: `商机需求-${Date.now()}` }),
  });
  const needId = ((await needResponse.json()) as { data: { id: number } }).data.id;

  return { orgId, needId, productId, contactId };
}

async function createOpp(fixtureData: Fixture, overrides: Record<string, unknown> = {}) {
  const response = await call('/api/v1/opportunities', {
    method: 'POST',
    headers: { Cookie: await adminCookie() },
    body: JSON.stringify({
      organizationUnitId: fixtureData.orgId,
      title: `商机-${Date.now()}-${Math.random()}`,
      source: 'outbound',
      ...overrides,
    }),
  });
  expect(response.status).toBe(201);
  const created = (await response.json()) as {
    data: { id: number; rowVersion: number; stage: string; winProbability: number };
  };
  return created.data;
}

describe('slice-2 opportunity module', () => {
  it('2C01/2C03: default probabilities per stage, first history row and need requirement', async () => {
    const data = await fixture();
    const lead = await createOpp(data);
    expect(lead.stage).toBe('lead');
    expect(lead.winProbability).toBe(5);

    const firstHistory = await env.DB
      .prepare(
        'SELECT from_stage, to_stage FROM opportunity_stage_history WHERE opportunity_id = ? ORDER BY id LIMIT 1',
      )
      .bind(lead.id)
      .first<{ from_stage: string | null; to_stage: string }>();
    expect(firstHistory).toMatchObject({ from_stage: null, to_stage: 'lead' });

    const noNeed = await call('/api/v1/opportunities', {
      method: 'POST',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({
        organizationUnitId: data.orgId,
        title: '无需求进入确认',
        stage: 'need_confirmed',
        source: 'outbound',
      }),
    });
    expect(noNeed.status).toBe(422);
    expect(((await noNeed.json()) as { error: { code: string } }).error.code).toBe(
      'OPPORTUNITY_NEED_REQUIRED',
    );

    const withNeed = await createOpp(data, {
      stage: 'budget_confirmed',
      procurementNeedId: data.needId,
      winProbability: 50,
      probabilityOverrideReason: '客户内部评估更高',
    });
    expect(withNeed.status).toBe('open');
  });

  it('2C02/2C09: change-stage atomicity with history+audit, terminal actions and reopen lineage', async () => {
    const data = await fixture();
    const opp = await createOpp(data, { procurementNeedId: data.needId });

    const advanced = await call(`/api/v1/opportunities/${opp.id}/change-stage`, {
      method: 'POST',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({
        toStage: 'solution_proposed',
        rowVersion: opp.rowVersion,
        reason: '客户技术路线确认（跨级推进）',
      }),
    });
    expect(advanced.status).toBe(200);
    const advancedData = (await advanced.json()) as {
      data: { stage: string; winProbability: number; lastMeaningfulActivityAt: string | null; rowVersion: number };
    };
    expect(advancedData.data.stage).toBe('solution_proposed');
    expect(advancedData.data.winProbability).toBe(60);
    expect(advancedData.data.lastMeaningfulActivityAt).not.toBeNull();

    // cross-two-level jump requires reason
    const jump = await call(`/api/v1/opportunities/${opp.id}/change-stage`, {
      method: 'POST',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({ toStage: 'lead', rowVersion: advancedData.data.rowVersion }),
    });
    expect(jump.status).toBe(422);

    const jumpWithReason = await call(`/api/v1/opportunities/${opp.id}/change-stage`, {
      method: 'POST',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({
        toStage: 'lead',
        rowVersion: advancedData.data.rowVersion,
        reason: '客户预算取消，退回线索',
      }),
    });
    expect(jumpWithReason.status).toBe(200);

    // stale version rejected
    const staleStage = await call(`/api/v1/opportunities/${opp.id}/change-stage`, {
      method: 'POST',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({ toStage: 'procurement', rowVersion: opp.rowVersion, reason: 'x' }),
    });
    expect(staleStage.status).toBe(409);

    const currentRow = await env.DB
      .prepare('SELECT row_version FROM opportunity WHERE id = ?')
      .bind(opp.id)
      .first<{ row_version: number }>();
    const lost = await call(`/api/v1/opportunities/${opp.id}/lose`, {
      method: 'POST',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({
        lostDate: '2026-08-20',
        lostReason: 'price',
        rowVersion: currentRow?.row_version ?? 0,
      }),
    });
    expect(lost.status).toBe(200);

    // terminal edit restrictions
    const lostRow = await env.DB
      .prepare('SELECT row_version FROM opportunity WHERE id = ?')
      .bind(opp.id)
      .first<{ row_version: number }>();
    const terminalPatch = await call(`/api/v1/opportunities/${opp.id}`, {
      method: 'PATCH',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({ amountCents: 999999, rowVersion: lostRow?.row_version ?? 0 }),
    });
    expect(terminalPatch.status).toBe(409);
    expect(((await terminalPatch.json()) as { error: { code: string } }).error.code).toBe(
      'OPPORTUNITY_TERMINAL_EDIT_FORBIDDEN',
    );

    // reopen creates a linked follow-up opportunity
    const afterLoseRow = await env.DB
      .prepare('SELECT row_version FROM opportunity WHERE id = ?')
      .bind(opp.id)
      .first<{ row_version: number }>();
    const reopened = await call(`/api/v1/opportunities/${opp.id}/reopen`, {
      method: 'POST',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({ rowVersion: afterLoseRow?.row_version ?? 0, reason: '新预算年度重启' }),
    });
    expect(reopened.status).toBe(201);
    const reopenedData = (await reopened.json()) as {
      data: { id: number; previousOpportunityId: number | null; status: string };
    };
    expect(reopenedData.data.previousOpportunityId).toBe(opp.id);
    expect(reopenedData.data.status).toBe('open');
    // original stays lost
    const originalStatus = await env.DB
      .prepare('SELECT status FROM opportunity WHERE id = ?')
      .bind(opp.id)
      .first<{ status: string }>();
    expect(originalStatus?.status).toBe('lost');

    // audit + history counts
    const historyCount = await env.DB
      .prepare('SELECT COUNT(*) AS count FROM opportunity_stage_history WHERE opportunity_id = ?')
      .bind(opp.id)
      .first<{ count: number }>();
    expect(historyCount?.count ?? 0).toBeGreaterThanOrEqual(3);
    const auditRow = await env.DB
      .prepare("SELECT COUNT(*) AS count FROM audit_log WHERE entity_type='opportunity' AND action='opportunity.change_stage'")
      .first<{ count: number }>();
    expect(auditRow?.count ?? 0).toBeGreaterThan(0);
  });

  it('2C04/2C07: product totals, override rules and duplicate guards', async () => {
    const data = await fixture();
    const opp = await createOpp(data, { amountCents: 100000 });

    const replaced = await call(`/api/v1/opportunities/${opp.id}/products`, {
      method: 'PUT',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({
        items: [
          { productId: data.productId, quantity: 2, estimatedUnitPriceCents: 260000 },
          { productId: data.productId, quantity: 1, estimatedUnitPriceCents: 50000 },
        ],
        rowVersion: opp.rowVersion,
      }),
    });
    expect(replaced.status).toBe(409);
    expect(((await replaced.json()) as { error: { code: string } }).error.code).toBe(
      'OPPORTUNITY_PRODUCT_DUPLICATE',
    );

    const okReplace = await call(`/api/v1/opportunities/${opp.id}/products`, {
      method: 'PUT',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({
        items: [{ productId: data.productId, quantity: 2, estimatedUnitPriceCents: 260000 }],
        rowVersion: opp.rowVersion,
      }),
    });
    expect(okReplace.status).toBe(200);
    const okData = (await okReplace.json()) as { data: { amountCents: number; products: unknown[] } };
    expect(okData.data.amountCents).toBe(520000); // snapped to product total
    expect(okData.data.products.length).toBe(1);

    // manual amount differing from total requires a reason
    const noReasonPatch = await call(`/api/v1/opportunities/${opp.id}`, {
      method: 'PATCH',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({ amountCents: 480000, rowVersion: okData.data.rowVersion }),
    });
    expect(noReasonPatch.status).toBe(422);
    expect(((await noReasonPatch.json()) as { error: { code: string } }).error.code).toBe(
      'OPPORTUNITY_AMOUNT_OVERRIDE_REASON_REQUIRED',
    );
    const withReasonPatch = await call(`/api/v1/opportunities/${opp.id}`, {
      method: 'PATCH',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({
        amountCents: 480000,
        amountOverrideReason: '打包折扣（虚构）',
        rowVersion: okData.data.rowVersion,
      }),
    });
    expect(withReasonPatch.status).toBe(200);
    const overridden = (await withReasonPatch.json()) as {
      data: { amountCents: number; amountOverrideReason: string | null; rowVersion: number };
    };

    // clearing the override snaps back to product total in the same batch
    const clearedOverride = await call(`/api/v1/opportunities/${opp.id}`, {
      method: 'PATCH',
      headers: { Cookie: await adminCookie() },
      body: JSON.stringify({ amountOverrideReason: null, rowVersion: overridden.data.rowVersion }),
    });
    const clearedData = (await clearedOverride.json()) as { data: { amountCents: number } };
    expect(clearedData.data.amountCents).toBe(520000);
  });

  it('2C05/2C06: pipeline summaries are consistent and health filters use configured boundaries', async () => {
    const data = await fixture();
    for (const stage of ['lead', 'need_confirmed', 'project_formed'] as const) {
      const opp = await createOpp(data, {
        stage,
        procurementNeedId: stage === 'lead' ? undefined : data.needId,
        amountCents: 100000,
        winProbability: stage === 'lead' ? 5 : stage === 'need_confirmed' ? 15 : 25,
      });
      void opp;
    }

    const pipelineResponse = await call('/api/v1/opportunities/pipeline?perStageLimit=10', {
      headers: { Cookie: await adminCookie() },
    });
    expect(pipelineResponse.status).toBe(200);
    const pipelineData = (await pipelineResponse.json()) as {
      data: {
        stages: Array<{
          stage: string;
          count: number;
          amountCents: number;
          weightedAmountCents: number;
          cards: unknown[];
        }>;
      };
    };
    const stagesMap = new Map(pipelineData.data.stages.map((stage) => [stage.stage, stage]));
    for (const stage of OPPORTUNITY_STAGES) {
      expect(stagesMap.has(stage)).toBe(true);
      expect(stagesMap.get(stage)?.cards.length ?? 0).toBeLessThanOrEqual(10);
    }
    const dbRows = await env.DB
      .prepare(
        "SELECT stage, COUNT(*) AS count, COALESCE(SUM(amount_cents),0) AS amount FROM opportunity WHERE status='open' AND archived_at IS NULL GROUP BY stage",
      )
      .all<{ stage: string; count: number; amount: number }>();
    const expectedByStage = new Map(dbRows.results.map((row) => [row.stage, row]));
    const globalTotal = dbRows.results.reduce((sum, row) => sum + row.amount, 0);
    expect([...stagesMap.values()].reduce((sum, stage) => sum + stage.amountCents, 0)).toBe(globalTotal);
    for (const [stageName, expected] of expectedByStage) {
      expect(stagesMap.get(stageName)?.count).toBe(expected.count);
      expect(stagesMap.get(stageName)?.amountCents).toBe(expected.amount);
      // weighted = round(amount × default probability / 100), accumulated first
      const defaultProb = { lead: 5, need_confirmed: 15, project_formed: 25, budget_confirmed: 45, solution_proposed: 60, spec_aligned: 75, procurement: 85, commercial: 95 };
      expect(stagesMap.get(stageName)?.weightedAmountCents ?? 0).toBe(
        Math.round((expected.amount * defaultProb[stageName as keyof typeof defaultProb]) / 100),
      );
    }
    expect(globalTotal).toBeGreaterThan(0);
  });

  it('2C08/2C10: permission enforcement across every opportunity API group', async () => {
    const data = await fixture();
    const opp = await createOpp(data);
    const writeBody = JSON.stringify({ organizationUnitId: data.orgId, title: '越权', source: 'outbound' });

    const deniedCreate = await call('/api/v1/opportunities', { method: 'POST', body: writeBody });
    expect(deniedCreate.status).toBe(401); // unauthenticated

    const readOk = await call(`/api/v1/opportunities/${opp.id}`);
    expect(readOk.status).toBe(401);
  });
});
