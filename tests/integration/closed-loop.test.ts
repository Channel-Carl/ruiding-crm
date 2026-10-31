import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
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
      username: 'loop-root',
      displayName: '闭环管理员',
      password: 'LocalDevPassw0rd!',
    }),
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

async function draftContract(opts?: {
  withEndUser?: boolean;
  withItems?: boolean;
  withPlan?: boolean;
}): Promise<DraftFixture> {
  const cookie = await adminCookie();
  const stamp = `${Date.now()}-${Math.random()}`;
  const withEndUser = opts?.withEndUser ?? false;
  const withItems = opts?.withItems ?? true;
  const withPlan = opts?.withPlan ?? true;

  const orgId = (
    await json<{ data: { id: number } }>(
      await call('/api/v1/organization-units', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({ type: 'university', name: `闭环大学-${stamp}` }),
      }),
    )
  ).data.id;

  const productId = (
    await json<{ data: { id: number } }>(
      await call('/api/v1/products', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          brand: `LB${stamp}`,
          model: `LM${stamp}`,
          name: '闭环产品',
          category: '测试',
          inventoryMode: 'serial',
        }),
      }),
    )
  ).data.id;

  const oppId = (
    await json<{ data: { id: number } }>(
      await call('/api/v1/opportunities', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          organizationUnitId: orgId,
          title: `闭环商机-${stamp}`,
          source: 'outbound',
        }),
      }),
    )
  ).data.id;

  const created = await json<{ data: { id: number; rowVersion: number } }>(
    await call('/api/v1/contracts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        title: `闭环合同-${stamp}`,
        amountCents: 100000,
        opportunityIds: [oppId],
      }),
    }),
  );
  expect(
    (await call(`/api/v1/contracts/${created.data.id}`, { headers: { Cookie: cookie } })).status,
  ).toBe(200);
  let rowVersion = created.data.rowVersion;
  const contractId = created.data.id;

  const parties = [{ organizationUnitId: orgId, role: 'buyer', nameSnapshot: '买方' }];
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

  if (withPlan) {
    const plan = await call(`/api/v1/contracts/${contractId}/payment-installments`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        items: [{ seqNo: 1, name: '全款', dueDate: '2026-12-31', amountCents: 100000 }],
        rowVersion,
      }),
    });
    expect(plan.status).toBe(200);
  }
  const beforeSign = await json<{ data: { rowVersion: number } }>(
    await call(`/api/v1/contracts/${contractId}`, { headers: { Cookie: cookie } }),
  );
  rowVersion = beforeSign.data.rowVersion;

  return { cookie, orgId, productId, oppId, contractId, rowVersion };
}

describe('closed-loop fixes', () => {
  it('preserves explicit contract amounts when draft product items change', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: false, withPlan: true });
    const response = await call(`/api/v1/contracts/${fx.contractId}/items`, {
      method: 'PUT',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        items: [
          {
            seqNo: 1,
            productId: fx.productId,
            brandSnapshot: '联动品牌',
            modelSnapshot: '联动型号',
            description: '两台联动设备',
            quantity: 2,
            unitPriceCents: 65000,
            warrantyMonths: 12,
            warrantyStartRule: 'installation',
          },
        ],
        rowVersion: fx.rowVersion,
      }),
    });

    expect(response.status).toBe(200);
    const body = await json<{
      data: {
        amountCents: number;
        actualAmountCents: number;
        derived: {
          itemTotalCents: number;
          plannedTotalCents: number;
          outstandingCents: number;
          amountDifferenceCents: number | null;
          planDifferenceCents: number | null;
        };
      };
    }>(response);
    expect(body.data.amountCents).toBe(100000);
    expect(body.data.actualAmountCents).toBe(100000);
    expect(body.data.derived.itemTotalCents).toBe(130000);
    expect(body.data.derived.outstandingCents).toBe(100000);
    expect(body.data.derived.amountDifferenceCents).toBe(30000);
    expect(body.data.derived.plannedTotalCents).toBe(100000);
    expect(body.data.derived.planDifferenceCents).toBe(0);
  });

  it('keeps the actual contract amount as an independent information field', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: true, withPlan: true });
    const before = await json<{
      data: { amountCents: number; actualAmountCents: number; rowVersion: number };
    }>(await call(`/api/v1/contracts/${fx.contractId}`, { headers: { Cookie: fx.cookie } }));
    expect(before.data.actualAmountCents).toBe(before.data.amountCents);

    const signed = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-09-05', rowVersion: before.data.rowVersion }),
    });
    expect(signed.status).toBe(200);
    const signedBody = await json<{
      data: { amountCents: number; actualAmountCents: number; rowVersion: number };
    }>(signed);

    const updated = await call(`/api/v1/contracts/${fx.contractId}`, {
      method: 'PATCH',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ actualAmountCents: 88000, rowVersion: signedBody.data.rowVersion }),
    });
    expect(updated.status).toBe(200);
    const updatedBody = await json<{
      data: {
        amountCents: number;
        actualAmountCents: number;
        rowVersion: number;
        derived: { outstandingCents: number };
      };
    }>(updated);
    expect(updatedBody.data.amountCents).toBe(100000);
    expect(updatedBody.data.actualAmountCents).toBe(88000);
    // 应收口径是合同金额：改实际合同额不影响未收，也不改写回款计划。
    expect(updatedBody.data.derived.outstandingCents).toBe(100000);

    const plan = await env.DB.prepare(
      `SELECT id, amount_cents FROM payment_installment
       WHERE contract_id = ? AND cancelled_at IS NULL`,
    )
      .bind(fx.contractId)
      .first<{ id: number; amount_cents: number }>();
    expect(plan).toMatchObject({ amount_cents: 100000 });

    expect(
      await env.DB.prepare(
        `SELECT COUNT(*) AS count FROM audit_log
         WHERE entity_type = 'contract' AND entity_id = ? AND action = 'contract.update'
           AND after_json LIKE '%"actualAmountCents":88000%'`,
      )
        .bind(fx.contractId)
        .first<{ count: number }>(),
    ).toMatchObject({ count: 1 });

    const receipt = await call(`/api/v1/payment-installments/${plan?.id}/receipts`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        receivedDate: '2026-09-06',
        amountCents: 80000,
        method: 'bank_transfer',
        idempotencyKey: crypto.randomUUID(),
      }),
    });
    expect(receipt.status).toBe(201);

    // 实际合同额低于已收金额不再被拦截：它不参与任何回款判断。
    const belowReceived = await call(`/api/v1/contracts/${fx.contractId}`, {
      method: 'PATCH',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        actualAmountCents: 70000,
        rowVersion: updatedBody.data.rowVersion,
      }),
    });
    expect(belowReceived.status).toBe(200);
    expect(
      (await json<{ data: { amountCents: number; actualAmountCents: number } }>(belowReceived))
        .data,
    ).toMatchObject({ amountCents: 100000, actualAmountCents: 70000 });
  });

  it('groups a later receipt into the contract signing month in the twelve-month trend', async () => {
    const before = await json<{
      data: {
        outstandingTotalCents: number;
        months: Array<{
          month: string;
          signedCents: number;
          receivedCents: number;
          actualReceivedCents: number;
        }>;
      };
    }>(
      await call('/api/v1/contracts/receivables/summary', {
        headers: { Cookie: await adminCookie() },
      }),
    );
    const fx = await draftContract({ withEndUser: true, withItems: false, withPlan: true });
    const signed = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-06-10', rowVersion: fx.rowVersion }),
    });
    expect(signed.status).toBe(200);

    const plan = await json<{ data: { items: Array<{ id: number }> } }>(
      await call(`/api/v1/contracts/${fx.contractId}/payment-installments`, {
        headers: { Cookie: fx.cookie },
      }),
    );
    const receipt = await call(`/api/v1/payment-installments/${plan.data.items[0]!.id}/receipts`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        receivedDate: '2026-07-15',
        amountCents: 25000,
        method: 'bank_transfer',
        idempotencyKey: crypto.randomUUID(),
      }),
    });
    expect(receipt.status).toBe(201);

    const response = await call('/api/v1/contracts/receivables/summary', {
      headers: { Cookie: fx.cookie },
    });
    expect(response.status).toBe(200);
    const body = await json<{
      data: {
        contractCount: number;
        outstandingTotalCents: number;
        months: Array<{
          month: string;
          signedCents: number;
          receivedCents: number;
          actualReceivedCents: number;
        }>;
      };
    }>(response);
    expect(body.data.contractCount).toBeGreaterThan(0);
    expect(body.data.outstandingTotalCents).toBe(before.data.outstandingTotalCents + 75000);
    expect(body.data.months).toHaveLength(12);
    expect(body.data.months.every((month) => /^\d{4}-\d{2}$/.test(month.month))).toBe(true);
    const beforeJune = before.data.months.find((month) => month.month === '2026-06');
    const beforeJuly = before.data.months.find((month) => month.month === '2026-07');
    const june = body.data.months.find((month) => month.month === '2026-06');
    const july = body.data.months.find((month) => month.month === '2026-07');
    expect(june?.signedCents).toBe((beforeJune?.signedCents ?? 0) + 100000);
    expect(june?.receivedCents).toBe((beforeJune?.receivedCents ?? 0) + 25000);
    expect(july?.receivedCents).toBe(beforeJuly?.receivedCents ?? 0);
    expect(june?.actualReceivedCents).toBe(beforeJune?.actualReceivedCents ?? 0);
    expect(july?.actualReceivedCents).toBe((beforeJuly?.actualReceivedCents ?? 0) + 25000);
    expect(body.data.collectionPeriods.map((period) => period.key)).toEqual([
      'year',
      'month',
      'week',
    ]);
    expect(body.data.collectionPeriods[0]?.dueCents).toBeGreaterThanOrEqual(0);
  });

  it('updates warranty for a signed contract without reopening its commercial terms', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: true });
    const signed = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-08-27', rowVersion: fx.rowVersion }),
    });
    expect(signed.status).toBe(200);
    const signedBody = await json<{ data: { rowVersion: number; items: Array<{ id: number }> } }>(
      signed,
    );

    const updated = await call(`/api/v1/contracts/${fx.contractId}/warranty`, {
      method: 'PUT',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        warrantyStart: '2026-09-01',
        warrantyEnd: '2027-08-01',
        rowVersion: signedBody.data.rowVersion,
      }),
    });
    expect(updated.status).toBe(200);
    const detail = await json<{
      data: {
        amountCents: number;
        rowVersion: number;
        items: Array<{
          id: number;
          warrantyMonths: number;
          warrantyStartRule: string;
          specifiedWarrantyStartDate: string | null;
        }>;
      };
    }>(updated);
    expect(detail.data.amountCents).toBe(100000);
    expect(detail.data.items[0]).toMatchObject({
      warrantyMonths: 11,
      warrantyStartRule: 'specified',
      specifiedWarrantyStartDate: '2026-09-01',
    });
    expect(
      await env.DB.prepare(
        `SELECT warranty_start_date, warranty_until FROM asset
         WHERE contract_item_id = ?`,
      )
        .bind(detail.data.items[0]!.id)
        .first<{ warranty_start_date: string | null; warranty_until: string | null }>(),
    ).toMatchObject({ warranty_start_date: '2026-09-01', warranty_until: '2027-08-01' });
    expect(
      await env.DB.prepare(
        `SELECT COUNT(*) AS count FROM audit_log
         WHERE entity_type = 'contract' AND entity_id = ? AND action = 'contract.warranty.update'`,
      )
        .bind(fx.contractId)
        .first<{ count: number }>(),
    ).toMatchObject({ count: 1 });

    const invalid = await call(`/api/v1/contracts/${fx.contractId}/warranty`, {
      method: 'PUT',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        warrantyStart: '2026-09-01',
        warrantyEnd: '2027-08-02',
        rowVersion: detail.data.rowVersion,
      }),
    });
    expect(invalid.status).toBe(422);
  });

  it('rejects new seller parties while retaining the legacy database role', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: false });
    const response = await call(`/api/v1/contracts/${fx.contractId}/parties`, {
      method: 'PUT',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        parties: [{ organizationUnitId: fx.orgId, role: 'seller', nameSnapshot: '瑞顶' }],
        rowVersion: fx.rowVersion,
      }),
    });

    expect(response.status).toBe(422);
  });

  it('does not require or warn about a seller party', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: true });
    const detail = await json<{
      data: { derived: { missingRoles: string[] }; warnings: string[] };
    }>(await call(`/api/v1/contracts/${fx.contractId}`, { headers: { Cookie: fx.cookie } }));

    expect(detail.data.derived.missingRoles).toEqual([]);
    expect(detail.data.warnings.join('\n')).not.toMatch(/seller|销售方/);

    const sign = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-08-27', rowVersion: fx.rowVersion }),
    });
    expect(sign.status).toBe(200);
  });

  it('rejects sign when product lines exist without an end_user', async () => {
    const fx = await draftContract({ withEndUser: false, withItems: true });
    const sign = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-08-27', rowVersion: fx.rowVersion }),
    });
    expect(sign.status).toBe(409);
    expect((await json<{ error: { code: string } }>(sign)).error.code).toBe(
      'CONTRACT_SIGN_INCOMPLETE',
    );
  });

  it('sets current_blocker to 已成交 on win and on sign-with-win', async () => {
    const cookie = await adminCookie();
    const stamp = `${Date.now()}-${Math.random()}`;
    const orgId = (
      await json<{ data: { id: number } }>(
        await call('/api/v1/organization-units', {
          method: 'POST',
          headers: { Cookie: cookie },
          body: JSON.stringify({ type: 'university', name: `成交大学-${stamp}` }),
        }),
      )
    ).data.id;
    const created = await json<{ data: { id: number; rowVersion: number } }>(
      await call('/api/v1/opportunities', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          organizationUnitId: orgId,
          title: `成交商机-${stamp}`,
          source: 'outbound',
        }),
      }),
    );
    const won = await call(`/api/v1/opportunities/${created.data.id}/win`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ rowVersion: created.data.rowVersion, wonDate: '2026-08-27' }),
    });
    expect(won.status).toBe(200);
    expect(
      (await json<{ data: { currentBlocker: string | null; status: string } }>(won)).data,
    ).toMatchObject({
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
      await call(`/api/v1/contracts?opportunityId=${otherOpp.data.id}`, {
        headers: { Cookie: fx.cookie },
      }),
    );
    expect(empty.data.items.some((row) => row.id === fx.contractId)).toBe(false);
  });

  it('enriches contract list rows with buyer and linked opportunity', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: false });
    const listed = await json<{
      data: {
        items: Array<{
          id: number;
          buyerName: string | null;
          endUserName: string | null;
          endUserOrganizationId: number | null;
          opportunityTitle: string | null;
          opportunityExtraCount: number;
        }>;
      };
    }>(
      await call(`/api/v1/contracts?opportunityId=${fx.oppId}`, { headers: { Cookie: fx.cookie } }),
    );
    const row = listed.data.items.find((item) => item.id === fx.contractId);
    expect(row).toBeDefined();
    expect(row?.buyerName).toBe('买方');
    expect(row?.endUserName).toBe('最终用户');
    expect(row?.endUserOrganizationId).toBe(fx.orgId);
    expect(row?.opportunityTitle).toMatch(/^闭环商机-/);
    expect(row?.opportunityExtraCount).toBe(0);
  });

  it('includes the contract buyer in receivables rows and buyer search', async () => {
    const fx = await draftContract({ withItems: false, withPlan: true });
    const signed = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-09-07', rowVersion: fx.rowVersion }),
    });
    expect(signed.status).toBe(200);

    const response = await call('/api/v1/contracts/receivables?q=%E4%B9%B0%E6%96%B9', {
      headers: { Cookie: fx.cookie },
    });
    expect(response.status).toBe(200);
    const body = await json<{
      data: { items: Array<{ id: number; buyerName: string | null }> };
    }>(response);
    expect(body.data.items).toContainEqual(
      expect.objectContaining({ id: fx.contractId, buyerName: '买方' }),
    );
  });

  it('archives and restores a draft contract', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: false });
    const archived = await json<{
      data: { id: number; archivedAt: string | null; rowVersion: number };
    }>(
      await call(`/api/v1/contracts/${fx.contractId}/archive`, {
        method: 'POST',
        headers: { Cookie: fx.cookie },
        body: JSON.stringify({ rowVersion: fx.rowVersion, reason: '测试归档' }),
      }),
    );
    expect(archived.data.archivedAt).toBeTruthy();

    const hidden = await json<{ data: { items: Array<{ id: number }> } }>(
      await call('/api/v1/contracts', { headers: { Cookie: fx.cookie } }),
    );
    expect(hidden.data.items.some((item) => item.id === fx.contractId)).toBe(false);

    const visible = await json<{ data: { items: Array<{ id: number }> } }>(
      await call('/api/v1/contracts?archived=true', { headers: { Cookie: fx.cookie } }),
    );
    expect(visible.data.items.some((item) => item.id === fx.contractId)).toBe(true);

    const restored = await json<{ data: { archivedAt: string | null } }>(
      await call(`/api/v1/contracts/${fx.contractId}/restore`, {
        method: 'POST',
        headers: { Cookie: fx.cookie },
        body: JSON.stringify({ rowVersion: archived.data.rowVersion, reason: '测试恢复' }),
      }),
    );
    expect(restored.data.archivedAt).toBeNull();
  });

  it('archives a cancelled contract', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: false });
    const cancelled = await json<{ data: { rowVersion: number; status: string } }>(
      await call(`/api/v1/contracts/${fx.contractId}/cancel`, {
        method: 'POST',
        headers: { Cookie: fx.cookie },
        body: JSON.stringify({ rowVersion: fx.rowVersion, reason: '测试作废后归档' }),
      }),
    );
    expect(cancelled.data.status).toBe('cancelled');

    const archived = await json<{ data: { archivedAt: string | null } }>(
      await call(`/api/v1/contracts/${fx.contractId}/archive`, {
        method: 'POST',
        headers: { Cookie: fx.cookie },
        body: JSON.stringify({ rowVersion: cancelled.data.rowVersion, reason: '作废合同归档' }),
      }),
    );
    expect(archived.data.archivedAt).toBeTruthy();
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
      await call(`/api/v1/contracts/${fx.contractId}/payment-installments`, {
        headers: { Cookie: fx.cookie },
      }),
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
      await json<{ data: { id: number } }>(
        await call('/api/v1/organization-units', {
          method: 'POST',
          headers: { Cookie: cookie },
          body: JSON.stringify({ type: 'university', name: `售后闭环-${stamp}` }),
        }),
      )
    ).data.id;
    const assetId = (
      await json<{ data: { id: number } }>(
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
      )
    ).data.id;

    const contactResponse = await call('/api/v1/contacts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ name: '售后必填测试联系人' }),
    });
    expect(contactResponse.status).toBe(201);
    const contactId = ((await contactResponse.json()) as { data: { id: number } }).data.id;
    const created = await json<{
      data: { id: number; rowVersion: number; scheduledAt: string | null };
    }>(
      await call('/api/v1/service-cases', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: JSON.stringify({
          reportedByContactId: contactId,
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
    const after = await json<{
      data: { scheduledAt: string | null; subject: string; rowVersion: number };
    }>(patched);
    expect(after.data.subject).toBe('闭环售后-改标题');
    expect(after.data.scheduledAt).toBe('2026-08-27T02:00:00.000Z');

    const cleared = await call(`/api/v1/service-cases/${created.data.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
      body: JSON.stringify({ scheduledAt: null, rowVersion: after.data.rowVersion }),
    });
    expect(cleared.status).toBe(200);
    expect(
      (await json<{ data: { scheduledAt: string | null } }>(cleared)).data.scheduledAt,
    ).toBeNull();
  });

  it('registers a receipt on a performing contract that was signed without a payment plan', async () => {
    const fx = await draftContract({ withEndUser: true, withPlan: false });
    const signed = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        signDate: '2026-08-27',
        rowVersion: fx.rowVersion,
        markLinkedOpportunitiesWon: false,
      }),
    });
    expect(signed.status).toBe(200);
    let rowVersion = (await json<{ data: { rowVersion: number } }>(signed)).data.rowVersion;

    const afterSign = await json<{
      data: { items: Array<{ id: number; amountCents: number; cancelledAt: string | null }> };
    }>(
      await call(`/api/v1/contracts/${fx.contractId}/payment-installments`, {
        headers: { Cookie: fx.cookie },
      }),
    );
    expect(afterSign.data.items).toHaveLength(1);
    expect(afterSign.data.items[0]?.amountCents).toBe(100000);

    await env.DB.prepare('DELETE FROM payment_installment WHERE contract_id = ?')
      .bind(fx.contractId)
      .run();

    const started = await call(`/api/v1/contracts/${fx.contractId}/start-performance`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ rowVersion }),
    });
    expect(started.status).toBe(200);
    rowVersion = (await json<{ data: { rowVersion: number } }>(started)).data.rowVersion;

    const replace = await call(`/api/v1/contracts/${fx.contractId}/payment-installments`, {
      method: 'PUT',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        items: [{ seqNo: 1, name: '全款', dueDate: '2026-12-31', amountCents: 100000 }],
        rowVersion,
      }),
    });
    expect(replace.status).toBe(409);
    expect((await json<{ error: { code: string; message: string } }>(replace)).error.code).toBe(
      'CONTRACT_STATUS_TRANSITION_INVALID',
    );

    const ensured = await call(`/api/v1/contracts/${fx.contractId}/payment-installments/default`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
    });
    expect(ensured.status).toBe(200);
    const plan = await json<{
      data: { items: Array<{ id: number; amountCents: number; cancelledAt: string | null }> };
    }>(ensured);
    expect(plan.data.items.filter((item) => item.cancelledAt === null)).toHaveLength(1);
    expect(plan.data.items[0]?.amountCents).toBe(100000);

    const again = await call(`/api/v1/contracts/${fx.contractId}/payment-installments/default`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
    });
    expect(again.status).toBe(200);
    expect((await json<{ data: { items: Array<{ id: number }> } }>(again)).data.items[0]?.id).toBe(
      plan.data.items[0]?.id,
    );

    const receipt = await call(`/api/v1/payment-installments/${plan.data.items[0]!.id}/receipts`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({
        receivedDate: shanghaiToday(new Date().toISOString()),
        amountCents: 100000,
        method: 'bank_transfer',
        idempotencyKey: crypto.randomUUID(),
      }),
    });
    expect(receipt.status).toBe(201);

    const detail = await json<{ data: { derived: { receivedTotalCents: number } } }>(
      await call(`/api/v1/contracts/${fx.contractId}`, { headers: { Cookie: fx.cookie } }),
    );
    expect(detail.data.derived.receivedTotalCents).toBe(100000);
  });

  it('rejects an incomplete active plan and uses the next sequence after cancelled history', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: false, withPlan: false });
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO payment_installment
         (contract_id, seq_no, name, due_date, amount_cents, created_at, updated_at)
       VALUES (?, 1, '历史首期', '2026-12-31', 50000, ?, ?)`,
    )
      .bind(fx.contractId, now, now)
      .run();

    const mismatch = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-09-01', rowVersion: fx.rowVersion }),
    });
    expect(mismatch.status).toBe(422);
    expect((await json<{ error: { code: string } }>(mismatch)).error.code).toBe(
      'PAYMENT_PLAN_TOTAL_MISMATCH',
    );

    await env.DB.prepare(
      `UPDATE payment_installment
       SET cancelled_at = ?, cancelled_by_account_id = 1, cancel_reason = '测试历史取消'
       WHERE contract_id = ? AND seq_no = 1`,
    )
      .bind(now, fx.contractId)
      .run();
    const signed = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-09-01', rowVersion: fx.rowVersion }),
    });
    expect(signed.status).toBe(200);
    const rows = await env.DB.prepare(
      `SELECT seq_no, amount_cents FROM payment_installment
       WHERE contract_id = ? AND cancelled_at IS NULL`,
    )
      .bind(fx.contractId)
      .all<{ seq_no: number; amount_cents: number }>();
    expect(rows.results).toEqual([{ seq_no: 2, amount_cents: 100000 }]);
  });

  it('validates receipt amounts, deduplicates retries, and reverses exactly once', async () => {
    const fx = await draftContract({ withEndUser: true, withItems: false, withPlan: true });
    const signed = await call(`/api/v1/contracts/${fx.contractId}/sign`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ signDate: '2026-09-01', rowVersion: fx.rowVersion }),
    });
    expect(signed.status).toBe(200);
    const plan = await json<{ data: { items: Array<{ id: number }> } }>(
      await call(`/api/v1/contracts/${fx.contractId}/payment-installments`, {
        headers: { Cookie: fx.cookie },
      }),
    );
    const installmentId = plan.data.items[0]!.id;
    const path = `/api/v1/payment-installments/${installmentId}/receipts`;

    for (const amountCents of [undefined, 0]) {
      const invalid = await call(path, {
        method: 'POST',
        headers: { Cookie: fx.cookie },
        body: JSON.stringify({
          receivedDate: shanghaiToday(new Date().toISOString()),
          ...(amountCents === undefined ? {} : { amountCents }),
          method: 'bank_transfer',
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      expect(invalid.status).toBe(422);
      expect((await json<{ error: { code: string } }>(invalid)).error.code).toBe(
        'VALIDATION_ERROR',
      );
    }

    const idempotencyKey = crypto.randomUUID();
    const payload = {
      receivedDate: shanghaiToday(new Date().toISOString()),
      amountCents: 50000,
      method: 'bank_transfer',
      idempotencyKey,
    };
    const first = await call(path, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify(payload),
    });
    const replay = await call(path, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify(payload),
    });
    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    const firstId = (await json<{ data: { id: number } }>(first)).data.id;
    expect((await json<{ data: { id: number } }>(replay)).data.id).toBe(firstId);
    const count = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM payment_receipt WHERE payment_installment_id = ? AND idempotency_key = ?',
    )
      .bind(installmentId, idempotencyKey)
      .first<{ count: number }>();
    expect(count?.count).toBe(1);

    const reversed = await call(`/api/v1/payment-receipts/${firstId}/reverse`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ receivedDate: payload.receivedDate, reason: '测试冲正' }),
    });
    expect(reversed.status).toBe(201);
    const duplicate = await call(`/api/v1/payment-receipts/${firstId}/reverse`, {
      method: 'POST',
      headers: { Cookie: fx.cookie },
      body: JSON.stringify({ receivedDate: payload.receivedDate, reason: '重复冲正' }),
    });
    expect(duplicate.status).toBe(409);
    expect((await json<{ error: { code: string } }>(duplicate)).error.code).toBe(
      'PAYMENT_REVERSAL_DUPLICATE',
    );
  });

  it('maps invalid list query parameters to validation errors instead of 500', async () => {
    const cookie = await adminCookie();
    for (const path of [
      '/api/v1/contracts?pageSize=999',
      '/api/v1/opportunities?pageSize=999',
      '/api/v1/payments/ledger?pageSize=999',
    ]) {
      const response = await call(path, { headers: { Cookie: cookie } });
      expect(response.status, path).toBe(422);
      expect((await json<{ error: { code: string } }>(response)).error.code).toBe(
        'VALIDATION_ERROR',
      );
    }
  });

  it('sorts contracts by lifecycle progress and totals only current-year signed actual amounts', async () => {
    const cookie = await adminCookie();
    const account = await env.DB.prepare('SELECT id FROM account WHERE username = ?')
      .bind('loop-root')
      .first<{ id: number }>();
    const baselineResponse = await call('/api/v1/contracts/stats', { headers: { Cookie: cookie } });
    const baseline = (await json<{ data: { yearSignedActualCents: number } }>(baselineResponse))
      .data.yearSignedActualCents;
    const marker = `进度排序-${Date.now()}-${Math.random()}`;
    const baseDigits = String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0');
    const now = new Date().toISOString();
    const statuses = ['draft', 'signed', 'performing', 'completed', 'cancelled'] as const;

    for (const [index, status] of statuses.entries()) {
      const signDate = status === 'draft' || status === 'cancelled' ? null : '2026-09-03';
      await env.DB.prepare(
        `INSERT INTO contract (
           contract_no, title, status, sign_date, amount_cents, actual_amount_cents, owner_account_id,
           cancelled_reason, created_by_account_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          `RD${baseDigits}${String(index).padStart(2, '0')}`,
          `${marker}-${status}`,
          status,
          signDate,
          10100 + index,
          20100 + index,
          account!.id,
          status === 'cancelled' ? '测试作废' : null,
          account!.id,
          now,
          now,
        )
        .run();
    }
    await env.DB.prepare(
      `INSERT INTO contract (
         contract_no, title, status, sign_date, amount_cents, owner_account_id,
         created_by_account_id, created_at, updated_at, archived_at, archived_by_account_id
       ) VALUES (?, ?, 'signed', '2026-09-03', 999999, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        `RD${baseDigits}90`,
        `${marker}-archived`,
        account!.id,
        account!.id,
        now,
        now,
        now,
        account!.id,
      )
      .run();
    await env.DB.prepare(
      `INSERT INTO contract (
         contract_no, title, status, sign_date, amount_cents, owner_account_id,
         created_by_account_id, created_at, updated_at
       ) VALUES (?, ?, 'signed', '2025-12-31', 888888, ?, ?, ?, ?)`,
    )
      .bind(`RD${baseDigits}91`, `${marker}-prior-year`, account!.id, account!.id, now, now)
      .run();

    const sorted = await call(
      `/api/v1/contracts?q=${encodeURIComponent(marker)}&sort=statusProgress&pageSize=20`,
      { headers: { Cookie: cookie } },
    );
    expect(sorted.status).toBe(200);
    const sortedBody = await json<{ data: { items: Array<{ status: string; title: string }> } }>(
      sorted,
    );
    expect(
      sortedBody.data.items
        .filter((item) => !item.title.endsWith('prior-year'))
        .map((item) => item.status),
    ).toEqual(['draft', 'signed', 'performing', 'completed', 'cancelled']);

    const afterResponse = await call('/api/v1/contracts/stats', { headers: { Cookie: cookie } });
    const after = (await json<{ data: { yearSignedActualCents: number } }>(afterResponse)).data
      .yearSignedActualCents;
    expect(after - baseline).toBe(20101 + 20102 + 20103);
  });
});
