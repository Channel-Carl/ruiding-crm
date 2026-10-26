import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { DATA_EXPORT_GROUPS, type DataExportResult } from '@ruiding/shared';
import { app } from '../../api/src/app';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { DataExportService } from '../../api/src/modules/system/data-export.service';
import { EXPORT_TABLES } from '../../api/src/modules/system/data-export-tables';

const now = '2026-10-24T08:00:00.000Z';
const secret = '不应导出的隐私备注13812345678';
let admin: { id: number; cookie: string };
let reader: { id: number; cookie: string };
let customer: number;
let buyer: number;
let contract: number;
let contact: number;
let duplicateContact: number;

async function insert(sql: string, ...values: unknown[]) {
  const row = await env.DB.prepare(sql)
    .bind(...values)
    .run();
  return Number(row.meta.last_row_id);
}
async function account(isAdmin: boolean) {
  const username = `export-${crypto.randomUUID()}`;
  const id = await insert(
    `INSERT INTO account (username, username_normalized, display_name, password_algorithm, password_iterations, password_salt, password_hash, is_admin, is_active, must_change_password, password_changed_at, created_at, updated_at) VALUES (?, ?, ?, 'pbkdf2-sha256', 1, 'test-salt', 'credential-sentinel', ?, 1, 0, ?, ?, ?)`,
    username,
    username,
    '导出测试员工',
    Number(isAdmin),
    now,
    now,
    now,
  );
  const token = crypto.randomUUID();
  await insert(
    `INSERT INTO session (account_id, token_hash, expires_at, absolute_expires_at, created_at, last_seen_at) VALUES (?, ?, '2099-01-01', '2099-01-01', ?, ?)`,
    id,
    await sha256Hex(token),
    now,
    now,
  );
  return { id, cookie: `${SESSION_COOKIE_NAME}=${token}` };
}
async function call(path: string, cookie?: string, body?: unknown) {
  return app.request(
    `https://localhost/api/v1/system/data-export/${path}`,
    {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        Origin: env.APP_ORIGIN,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
}
async function generate(cookie: string, groups: string[], masked?: boolean) {
  const response = await call('generate', cookie, masked === undefined ? { groups } : { groups, masked });
  const body = (await response.json()) as { data: DataExportResult; error?: { message: string } };
  expect(response.status, body.error?.message).toBe(200);
  return body.data;
}
function sheet(data: DataExportResult, name: string) {
  const result = data.sheets.find((item) => item.name === name);
  expect(result, name).toBeDefined();
  return result!;
}
function objectRows(data: DataExportResult, name: string) {
  const table = sheet(data, name);
  return table.rows.map((row) =>
    Object.fromEntries(table.columns.map((key, index) => [key, row[index]])),
  );
}

beforeAll(async () => {
  admin = await account(true);
  reader = await account(false);
  await insert(
    `INSERT INTO account_permission (account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id) VALUES (?, 'contract', 1, 0, 0, ?, ?)`,
    reader.id,
    now,
    admin.id,
  );
  customer = await insert(
    `INSERT INTO organization_unit (type, name, normalized_name, short_name, address, remark, created_at, updated_at) VALUES ('university', '隐私测试大学', '隐私测试大学', '隐测大', '保密地址某街88号', ?, ?, ?)`,
    secret,
    now,
    now,
  );
  buyer = await insert(
    `INSERT INTO organization_unit (type, name, normalized_name, created_at, updated_at) VALUES ('enterprise', '只对买方权限可见机构', '只对买方权限可见机构', ?, ?)`,
    now,
    now,
  );
  await insert(
    `INSERT INTO organization_alias (organization_unit_id, alias, normalized_alias, created_at) VALUES (?, '隐大', '隐大', ?)`,
    customer,
    now,
  );
  const child = await insert(
    `INSERT INTO organization_unit (parent_id, type, name, normalized_name, created_at, updated_at) VALUES (?, 'laboratory', '隐私测试实验室', '隐私测试实验室', ?, ?)`,
    customer,
    now,
    now,
  );
  contact = await insert(
    `INSERT INTO contact (name, phone, email, wechat, office_address, remark, created_at, updated_at) VALUES ('同名老师', '13812345678', 'teacher@example.com', 'teacher-private-wechat', '保密办公室', ?, ?, ?)`,
    secret,
    now,
    now,
  );
  duplicateContact = await insert(
    `INSERT INTO contact (name, created_at, updated_at) VALUES ('同名老师', ?, ?)`,
    now,
    now,
  );
  await insert(
    `INSERT INTO contact_affiliation (contact_id, organization_unit_id, is_primary, created_at, updated_at) VALUES (?, ?, 1, ?, ?)`,
    contact,
    child,
    now,
    now,
  );
  contract = await insert(
    `INSERT INTO contract (contract_no, title, status, amount_cents, actual_amount_cents, owner_account_id, created_by_account_id, completion_note, created_at, updated_at, archived_at) VALUES ('RD261024981', '隐私测试大学同名老师采购', 'draft', 123456, 120000, ?, ?, ?, ?, ?, ?)`,
    admin.id,
    admin.id,
    secret,
    now,
    now,
    now,
  );
  for (const [organization, role] of [
    [customer, 'end_user'],
    [buyer, 'buyer'],
  ] as const) {
    await insert(
      `INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot, address_snapshot, contact_snapshot, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      contract,
      organization,
      role,
      role === 'buyer' ? '买方历史名称' : '客户历史名称',
      secret,
      secret,
      now,
      now,
    );
  }
  const installment = await insert(
    `INSERT INTO payment_installment (contract_id, seq_no, name, due_date, amount_cents, created_at, updated_at) VALUES (?, 1, '同名老师尾款', '2026-11-01', 123456, ?, ?)`,
    contract,
    now,
    now,
  );
  await insert(
    `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method, remark, created_by_account_id, created_at) VALUES (?, '2026-10-24', 10000, 'bank_transfer', ?, ?, ?)`,
    installment,
    secret,
    admin.id,
    now,
  );
  await insert(
    `INSERT INTO product (brand, brand_normalized, model, model_normalized, name, category, specification, specification_normalized, created_at, updated_at) VALUES ('仪器品牌', '仪器品牌', 'MODEL-1', 'model-1', '隐大定制仪器', 'other', 'teacher@example.com', 'teacher@example.com', ?, ?)`,
    now,
    now,
  );
});

describe('customer data export', () => {
  it('requires authentication and rejects unknown ranges and arbitrary request fields', async () => {
    expect((await call('options')).status).toBe(401);
    expect((await call('generate', undefined, { groups: ['catalog'] })).status).toBe(401);
    for (const body of [
      { groups: [] },
      { groups: ['account'] },
      { groups: ['catalog', 'catalog'] },
      { groups: ['catalog'], raw: true },
    ]) {
      expect((await call('generate', admin.cookie, body)).status).toBe(422);
    }
  });

  it('runs every business query, includes archived records and keeps identities and relationships consistent', async () => {
    const result = await generate(
      admin.cookie,
      DATA_EXPORT_GROUPS.map((group) => group.key),
    );
    expect(result.sheets.length).toBe(EXPORT_TABLES.length);
    const institutions = objectRows(result, '客户机构');
    const alias = institutions.find(
      (row) => row['客户代号'] === `客户${String(customer).padStart(3, '0')}`,
    )!['客户代号'];
    expect(
      objectRows(result, '合同参与机构').find((row) => row['参与角色'] === 'end_user')!['客户代号'],
    ).toBe(alias);
    expect(institutions.some((row) => row['上级客户代号'] === alias)).toBe(true);
    const rows = objectRows(result, '合同');
    expect(rows.find((row) => row['合同编号'] === contract)).toMatchObject({
      '合同金额（元）': 1234.56,
      '实际合同额（元）': 1200,
      归档时间: now,
    });
    expect(objectRows(result, '实际回款')[0]!['金额（元）']).toBe(100);
    const contacts = objectRows(result, '联系人');
    expect(
      contacts.some((row) => row['联系人代号'] === `联系人${String(contact).padStart(3, '0')}`),
    ).toBe(true);
    expect(
      contacts.some(
        (row) => row['联系人代号'] === `联系人${String(duplicateContact).padStart(3, '0')}`,
      ),
    ).toBe(true);
    const business = JSON.stringify(result.sheets);
    for (const privateText of [
      '隐私测试大学',
      '隐测大',
      '隐大',
      '同名老师',
      '客户历史名称',
      secret,
      '13812345678',
      'teacher@example.com',
      'teacher-private-wechat',
      '保密地址',
      'credential-sentinel',
    ])
      expect(business).not.toContain(privateText);
    expect(business).toContain('MODEL-1');
    expect(business).toContain('仪器品牌');
    expect(JSON.stringify(result.identitySheets)).toContain('隐私测试大学');
    expect(JSON.stringify(result.identitySheets)).toContain('同名老师');
    const audit = await env.DB.prepare(
      `SELECT after_json FROM audit_log WHERE action = 'data_export.generate' ORDER BY id DESC LIMIT 1`,
    ).first<{ after_json: string }>();
    expect(audit!.after_json).toContain(result.batchId);
    expect(audit!.after_json).not.toContain('隐私测试大学');
    expect(audit!.after_json).not.toContain(secret);
  });

  it('exports unmasked raw data when masked is set to false', async () => {
    const result = await generate(
      admin.cookie,
      DATA_EXPORT_GROUPS.map((group) => group.key),
      false,
    );
    expect(result.masked).toBe(false);
    expect(result.identitySheets.length).toBe(0);
    expect(result.sheets.length).toBe(EXPORT_TABLES.length);

    const institutions = objectRows(result, '客户机构');
    const org = institutions.find((row) => row['客户机构编号'] === customer);
    expect(org).toBeDefined();
    expect(org!['机构名称']).toBe('隐私测试大学');
    expect(org!['机构简称']).toBe('隐测大');
    expect(org!['详细地址']).toBe('保密地址某街88号');

    const contacts = objectRows(result, '联系人');
    const con = contacts.find((row) => row['联系人编号'] === contact);
    expect(con).toBeDefined();
    expect(con!['姓名']).toBe('同名老师');
    expect(con!['电话']).toBe('13812345678');
    expect(con!['邮箱']).toBe('teacher@example.com');
    expect(con!['微信']).toBe('teacher-private-wechat');
    expect(con!['办公地址']).toBe('保密办公室');

    const contracts = objectRows(result, '合同');
    const ct = contracts.find((row) => row['合同编号'] === contract);
    expect(ct).toBeDefined();
    expect(ct!['合同单号']).toBe('RD261024981');
    expect(ct!['合同标题']).toBe('隐私测试大学同名老师采购');

    const parties = objectRows(result, '合同参与机构');
    expect(parties.some((row) => row['机构名称（快照）'] === '买方历史名称')).toBe(true);

    const products = objectRows(result, '产品目录');
    expect(products.some((row) => row['规格'] === 'teacher@example.com')).toBe(true);

    const audit = await env.DB.prepare(
      `SELECT after_json FROM audit_log WHERE action = 'data_export.generate' ORDER BY id DESC LIMIT 1`,
    ).first<{ after_json: string }>();
    expect(audit!.after_json).toContain('"masked":false');
  });

  it('keeps contract-only access, removes forbidden amount columns and does not reveal the buyer mapping', async () => {
    const options = await call('options', reader.cookie);
    expect(options.headers.get('Cache-Control')).toBe('no-store');
    const result = await generate(reader.cookie, ['contracts']);
    expect(sheet(result, '合同').columns).not.toContain('合同金额（元）');
    expect(sheet(result, '合同').columns).not.toContain('实际合同额（元）');
    expect(sheet(result, '合同产品').columns).not.toContain('单价（元）');
    expect(objectRows(result, '合同参与机构').some((row) => row['参与角色'] === 'buyer')).toBe(
      false,
    );
    const identities = JSON.stringify(result.identitySheets);
    expect(identities).toContain('隐私测试大学');
    expect(identities).not.toContain('只对买方权限可见机构');
    expect(identities).not.toContain('同名老师');
    expect((await call('generate', reader.cookie, { groups: ['customers'] })).status).toBe(403);
  });

  it('payment-only access exports actual receipts while hiding planned contract amounts', async () => {
    const user = await account(false);
    await insert(
      `INSERT INTO account_permission (account_id, module, can_view, updated_at, updated_by_account_id) VALUES (?, 'payment', 1, ?, ?)`,
      user.id,
      now,
      admin.id,
    );
    const result = await generate(user.cookie, ['payments']);
    expect(sheet(result, '回款计划').columns).not.toContain('计划金额（元）');
    expect(objectRows(result, '实际回款')[0]!['金额（元）']).toBe(100);
  });

  it('rechecks permission on generation even if the range was previously available', async () => {
    const user = await account(false);
    await insert(
      `INSERT INTO account_permission (account_id, module, can_view, updated_at, updated_by_account_id) VALUES (?, 'asset', 1, ?, ?)`,
      user.id,
      now,
      admin.id,
    );
    expect((await call('options', user.cookie)).status).toBe(200);
    await env.DB.prepare(`UPDATE account_permission SET can_view = 0 WHERE account_id = ?`)
      .bind(user.id)
      .run();
    expect((await call('generate', user.cookie, { groups: ['assets'] })).status).toBe(403);
  });

  it('does not return files if audit recording fails', async () => {
    const broken = {
      batch: env.DB.batch.bind(env.DB),
      prepare: (sql: string) =>
        env.DB.prepare(
          sql.includes('INSERT INTO audit_log')
            ? 'INSERT INTO deliberately_missing_table VALUES (1)'
            : sql,
        ),
    } as unknown as D1Database;
    await expect(
      new DataExportService(broken).generate(
        {
          id: admin.id,
          username: 'admin',
          displayName: 'admin',
          isAdmin: 1,
          isActive: 1,
          mustChangePassword: 0,
          rowVersion: 1,
        },
        ['catalog'],
        {
          actorAccountId: admin.id,
          operationId: crypto.randomUUID(),
          requestId: crypto.randomUUID(),
          now,
          ipHash: 'test',
        },
      ),
    ).rejects.toThrow();
  });
});
