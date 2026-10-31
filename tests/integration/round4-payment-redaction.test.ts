import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PERMISSION_MODULES } from '@ruiding/shared';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const origin = env.APP_ORIGIN;
const NOW = '2026-09-12T02:00:00.000Z';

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

async function adminCookie(): Promise<string> {
  await call('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' },
    body: JSON.stringify({
      username: 'redaction-root',
      displayName: '脱敏管理员',
      password: 'LocalDevPassw0rd!',
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'redaction-root', password: 'LocalDevPassw0rd!' }),
  });
  expect(login.status).toBe(200);
  return `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
}

async function paymentOnlyUser(cookie: string): Promise<string> {
  const username = `finance-${Date.now()}`;
  const created = await call('/api/v1/system/accounts', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      username,
      displayName: username,
      temporaryPassword: 'TempPassword12',
      isAdmin: false,
    }),
  });
  expect(created.status).toBe(201);
  const accountId = ((await created.json()) as { data: { id: number; rowVersion: number } }).data;
  await call(`/api/v1/system/accounts/${accountId.id}/permissions`, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: JSON.stringify({
      rowVersion: accountId.rowVersion,
      permissions: PERMISSION_MODULES.map((moduleName) => ({
        module: moduleName,
        canView: moduleName === 'payment',
        canEdit: moduleName === 'payment',
        canArchive: false,
      })),
    }),
  });
  const login = await call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password: 'TempPassword12' }),
  });
  const userCookie = `${SESSION_COOKIE_NAME}=${cookieFrom(login)}`;
  await call('/api/v1/auth/change-password', {
    method: 'POST',
    headers: { Cookie: userCookie },
    body: JSON.stringify({ currentPassword: 'TempPassword12', newPassword: 'ChangedPass1234' }),
  });
  return userCookie;
}

async function seedContract(): Promise<number> {
  const contractNo = `RD${String(Date.now()).slice(-9)}`;
  const result = await env.DB.prepare(
    `INSERT INTO contract (contract_no, title, amount_cents, owner_account_id, created_by_account_id, created_at, updated_at)
       VALUES (?, '脱敏测试合同', 100000, 1, 1, ?, ?)`,
  )
    .bind(contractNo, NOW, NOW)
    .run();
  return Number(result.meta.last_row_id);
}

describe('round4 payment amount redaction', () => {
  it('hides planned amounts but keeps received totals for a payment-only role', async () => {
    const cookie = await adminCookie();
    const contractId = await seedContract();

    const plan = await call(`/api/v1/contracts/${contractId}/payment-installments/default`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(plan.status).toBe(200);
    const installments = (await plan.json()) as { data: { items: Array<{ id: number }> } };
    const installmentId = installments.data.items[0]?.id;
    expect(installmentId).toBeTruthy();

    const receipt = await call(`/api/v1/payment-installments/${installmentId}/receipts`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({
        amountCents: 30000,
        receivedDate: '2026-09-10',
        method: 'bank_transfer',
        idempotencyKey: crypto.randomUUID(),
      }),
    });
    expect(receipt.status).toBe(201);

    const finance = await paymentOnlyUser(cookie);
    const asFinance = await call(`/api/v1/contracts/${contractId}/payment-installments`, {
      headers: { Cookie: finance },
    });
    expect(asFinance.status).toBe(200);
    const financeItem = (
      (await asFinance.json()) as {
        data: {
          items: Array<{ amountCents: number; outstandingCents: number; receivedCents: number }>;
        };
      }
    ).data.items[0];
    expect(financeItem.amountCents).toBe(0);
    expect(financeItem.outstandingCents).toBe(0);
    expect(financeItem.receivedCents).toBe(30000);

    const ledger = await call('/api/v1/payments/ledger', { headers: { Cookie: finance } });
    expect(ledger.status).toBe(200);
    const ledgerItem = (
      (await ledger.json()) as {
        data: {
          items: Array<{ amountCents: number; outstandingCents: number; receivedCents: number }>;
        };
      }
    ).data.items[0];
    expect(ledgerItem.amountCents).toBe(0);
    expect(ledgerItem.outstandingCents).toBe(0);
    expect(ledgerItem.receivedCents).toBe(30000);

    await env.DB.prepare("UPDATE contract SET status='signed', sign_date='2026-09-01' WHERE id=?")
      .bind(contractId)
      .run();
    const receivables = await call('/api/v1/contracts/receivables', {
      headers: { Cookie: finance },
    });
    expect(receivables.status).toBe(200);
    const receivableData = (await receivables.json()) as {
      data: { items: Array<{ clues: unknown }>; buyerExposure: unknown[] };
    };
    expect(receivableData.data.items).toHaveLength(1);
    expect(receivableData.data.items[0].clues).toBeNull();
    expect(receivableData.data.buyerExposure).toEqual([]);

    const asAdmin = await call(`/api/v1/contracts/${contractId}/payment-installments`, {
      headers: { Cookie: cookie },
    });
    const adminItem = (
      (await asAdmin.json()) as {
        data: { items: Array<{ amountCents: number; outstandingCents: number }> };
      }
    ).data.items[0];
    expect(adminItem.amountCents).toBe(100000);
    expect(adminItem.outstandingCents).toBe(70000);
  });
});
