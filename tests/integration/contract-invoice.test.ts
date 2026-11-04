import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../api/src/app';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const now = '2026-11-03T08:00:00.000Z';
let admin: string;
let viewer: string;

async function account(isAdmin: boolean) {
  const name = `invoice-${crypto.randomUUID()}`;
  const result = await env.DB.prepare(
    `INSERT INTO account(username,username_normalized,display_name,password_algorithm,password_iterations,
      password_salt,password_hash,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at)
     VALUES(?,?,?,'pbkdf2-sha256',1,'s','h',?,1,0,?,?,?)`,
  )
    .bind(name, name, name, Number(isAdmin), now, now, now)
    .run();
  const id = result.meta.last_row_id;
  if (!isAdmin) {
    await env.DB.prepare(
      "INSERT INTO account_permission(account_id,module,can_view,can_edit,can_archive,updated_at,updated_by_account_id) VALUES(?,'contract',1,0,0,?,?)",
    )
      .bind(id, now, id)
      .run();
  }
  const token = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO session(account_id,token_hash,expires_at,absolute_expires_at,created_at,last_seen_at) VALUES(?,?,'2099-01-01','2099-01-01',?,?)",
  )
    .bind(id, await sha256Hex(token), now, now)
    .run();
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function call(path: string, body?: unknown, cookie = admin, method?: string) {
  return app.request(
    `https://localhost/api/v1/contracts${path}`,
    {
      method: method ?? (body === undefined ? 'GET' : 'PATCH'),
      headers: { Cookie: cookie, Origin: env.APP_ORIGIN, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
}

async function draft() {
  const response = await call('', { title: '选填发票测试' }, admin, 'POST');
  expect(response.status).toBe(201);
  return ((await response.json()) as { data: { id: number; rowVersion: number } }).data;
}

async function stored(id: number) {
  return env.DB.prepare('SELECT * FROM contract WHERE id=?').bind(id).first<{
    invoice_date: string | null;
    invoice_type: string | null;
    invoice_number: string | null;
    row_version: number;
  }>();
}

async function updates(id: number) {
  const result = await env.DB.prepare(
    "SELECT before_json,after_json FROM audit_log WHERE entity_type='contract' AND entity_id=? AND action='contract.update' ORDER BY id",
  )
    .bind(id)
    .all<{ before_json: string; after_json: string }>();
  return result.results;
}

beforeAll(async () => {
  admin = await account(true);
  viewer = await account(false);
});

describe('optional contract invoice references', () => {
  it('keeps existing-style and newly created contracts empty without invoice input', async () => {
    const contract = await draft();
    const response = await call(`/${contract.id}`);
    expect(((await response.json()) as { data: unknown }).data).toMatchObject({
      invoiceDate: null,
      invoiceType: null,
      invoiceNumber: null,
    });
  });

  it.each([
    { invoiceDate: '2026-11-03' },
    { invoiceType: 'special' },
    { invoiceType: 'ordinary' },
    { invoiceNumber: '00012345678901234567' },
  ])('saves a single field independently and audits it: %j', async (fields) => {
    const contract = await draft();
    const saved = await call(`/${contract.id}`, { rowVersion: 1, ...fields });
    expect(saved.status).toBe(200);
    const read = await call(`/${contract.id}`);
    expect(((await read.json()) as { data: unknown }).data).toMatchObject({
      invoiceDate: null,
      invoiceType: null,
      invoiceNumber: null,
      ...fields,
      rowVersion: 2,
    });
    const logs = await updates(contract.id);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0]!.before_json)).toMatchObject({
      invoiceDate: null,
      invoiceType: null,
      invoiceNumber: null,
    });
    expect(JSON.parse(logs[0]!.after_json)).toMatchObject(fields);
  });

  it('preserves omitted fields during other saves and supports clearing every field', async () => {
    const contract = await draft();
    expect(
      (
        await call(`/${contract.id}`, {
          rowVersion: 1,
          invoiceDate: '2026-11-03',
          invoiceType: 'special',
          invoiceNumber: ' 0000123 ',
        })
      ).status,
    ).toBe(200);
    expect((await call(`/${contract.id}`, { rowVersion: 2, title: '只改主题' })).status).toBe(200);
    expect(await stored(contract.id)).toMatchObject({
      invoice_date: '2026-11-03',
      invoice_type: 'special',
      invoice_number: '0000123',
      row_version: 3,
    });
    expect(
      (
        await call(`/${contract.id}`, {
          rowVersion: 3,
          invoiceDate: null,
          invoiceType: null,
          invoiceNumber: '   ',
        })
      ).status,
    ).toBe(200);
    expect(await stored(contract.id)).toMatchObject({
      invoice_date: null,
      invoice_type: null,
      invoice_number: null,
      row_version: 4,
    });
  });

  it('rejects invalid date, type and overlong number without writes or audit entries', async () => {
    const contract = await draft();
    for (const fields of [
      { invoiceDate: '2026-02-30' },
      { invoiceType: 'unknown' },
      { invoiceNumber: '1'.repeat(101) },
      { invoiceNumber: 123 },
    ]) {
      const response = await call(`/${contract.id}`, { rowVersion: 1, ...fields });
      expect(response.status).toBe(422);
    }
    expect(await stored(contract.id)).toMatchObject({
      invoice_date: null,
      invoice_type: null,
      invoice_number: null,
      row_version: 1,
    });
    expect(await updates(contract.id)).toHaveLength(0);
  });

  it('rejects stale saves and read-only callers without overwriting saved data', async () => {
    const contract = await draft();
    expect((await call(`/${contract.id}`, { rowVersion: 1, invoiceNumber: '0001' })).status).toBe(
      200,
    );
    expect((await call(`/${contract.id}`, { rowVersion: 1, invoiceNumber: '0002' })).status).toBe(
      409,
    );
    expect(
      (await call(`/${contract.id}`, { rowVersion: 2, invoiceNumber: '0003' }, viewer)).status,
    ).toBe(403);
    expect((await call(`/${contract.id}`, undefined, viewer)).status).toBe(200);
    expect(await stored(contract.id)).toMatchObject({ invoice_number: '0001', row_version: 2 });
    expect(await updates(contract.id)).toHaveLength(1);
  });

  it.each(['signed', 'performing'])(
    'allows invoice input on %s contracts without shipment or items',
    async (status) => {
      const contract = await draft();
      await env.DB.prepare("UPDATE contract SET status=?,sign_date='2026-11-03' WHERE id=?")
        .bind(status, contract.id)
        .run();
      expect(
        (await call(`/${contract.id}`, { rowVersion: 1, invoiceType: 'ordinary' })).status,
      ).toBe(200);
      expect(await stored(contract.id)).toMatchObject({ invoice_type: 'ordinary' });
    },
  );

  it.each(['completed', 'cancelled', 'archived'])(
    'keeps existing %s contract editing restrictions',
    async (status) => {
      const contract = await draft();
      if (status === 'archived') {
        await env.DB.prepare('UPDATE contract SET archived_at=? WHERE id=?')
          .bind(now, contract.id)
          .run();
      } else {
        await env.DB.prepare(
          "UPDATE contract SET status=?,sign_date='2026-11-03',cancelled_reason=? WHERE id=?",
        )
          .bind(status, status === 'cancelled' ? '测试作废' : null, contract.id)
          .run();
      }
      expect((await call(`/${contract.id}`, { rowVersion: 1, invoiceNumber: '0001' })).status).toBe(
        status === 'archived' ? 404 : 409,
      );
      expect(await stored(contract.id)).toMatchObject({ invoice_number: null, row_version: 1 });
      expect(await updates(contract.id)).toHaveLength(0);
    },
  );
});
