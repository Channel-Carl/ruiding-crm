import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DATA_EXPORT_GROUPS,
  dataExportDateRangeSchema,
  type DataExportDateRange,
  type DataExportResult,
} from '@ruiding/shared';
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
async function generate(
  cookie: string,
  groups: string[],
  masked?: boolean,
  dateRange?: DataExportDateRange,
) {
  const response = await call('generate', cookie, {
    groups,
    ...(masked === undefined ? {} : { masked }),
    ...(dateRange ? { dateRange } : {}),
  });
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
      { groups: ['catalog'], dateRange: { startDate: '2025-01-01' } },
      { groups: ['catalog'], dateRange: { startDate: '2025-02-30', endDate: '2025-03-01' } },
      { groups: ['catalog'], dateRange: { startDate: '2025-12-31', endDate: '2025-01-01' } },
      {
        groups: ['catalog'],
        dateRange: { startDate: "2025-01-01' OR 1=1", endDate: '2025-12-31' },
      },
      {
        groups: ['catalog'],
        dateRange: { startDate: '2025-01-01', endDate: '2025-12-31', field: 'created_at' },
      },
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
      合同单号: 'RD261024981',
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
    expect(objectRows(result, '合同').find((row) => row['合同编号'] === contract)).toMatchObject({
      合同单号: 'RD261024981',
    });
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

  it('filters all sheets, preserves cross-period contract business, and keeps date-independent identities', async () => {
    const range = dataExportDateRangeSchema.parse({
      startDate: '2025-01-01',
      endDate: '2025-12-31',
    });
    const makeContract = (number: string, signDate: string | null) =>
      insert(
        `INSERT INTO contract (contract_no,title,status,sign_date,amount_cents,owner_account_id,created_by_account_id,created_at,updated_at) VALUES (?,'日期导出合同','draft',?,100000,?,?,?,?)`,
        number,
        signDate,
        admin.id,
        admin.id,
        now,
        now,
      );
    const first = await makeContract('RD250101991', range.startDate);
    const last = await makeContract('RD251231992', range.endDate);
    const old = await makeContract('RD241231993', '2024-12-31');
    const future = await makeContract('RD260101994', '2026-01-01');
    const missing = await makeContract('RD260101995', null);
    for (const [organization, role] of [
      [customer, 'end_user'],
      [buyer, 'buyer'],
    ] as const)
      await insert(
        `INSERT INTO contract_party (contract_id,organization_unit_id,role,name_snapshot,created_at,updated_at) VALUES (?,?,?,?,?,?)`,
        first,
        organization,
        role,
        role === 'buyer' ? '买方历史名称' : '客户历史名称',
        now,
        now,
      );
    const makePlan = (id: number, seq: number, due: string) =>
      insert(
        `INSERT INTO payment_installment (contract_id,seq_no,name,due_date,amount_cents,created_at,updated_at) VALUES (?,?,'日期测试',?,100000,?,?)`,
        id,
        seq,
        due,
        now,
        now,
      );
    const makeReceipt = (id: number, date: string) =>
      insert(
        `INSERT INTO payment_receipt (payment_installment_id,received_date,amount_cents,method,created_by_account_id,created_at) VALUES (?,?,100,'bank_transfer',?,?)`,
        id,
        date,
        admin.id,
        now,
      );
    const cohortPlan = await makePlan(first, 1, '2026-06-01');
    const cohortReceipt = await makeReceipt(cohortPlan, '2026-06-01');
    const oldPlan = await makePlan(old, 1, '2024-06-01');
    const periodReceipt = await makeReceipt(oldPlan, '2025-05-01');
    const excludedReceipt = await makeReceipt(oldPlan, '2026-05-01');
    const duePlan = await makePlan(old, 2, '2025-07-01');
    const duePlanFutureReceipt = await makeReceipt(duePlan, '2026-07-01');
    const makeDelivery = (id: number, number: string, date: string) =>
      insert(
        `INSERT INTO delivery_order (delivery_no,contract_id,status,shipped_date,created_at,updated_at) VALUES (?,?,'shipped',?,?,?)`,
        number,
        id,
        date,
        now,
        now,
      );
    const cohortDelivery = await makeDelivery(first, 'EXPORT-COHORT', '2026-06-01');
    const periodDelivery = await makeDelivery(old, 'EXPORT-PERIOD', '2025-05-01');
    const excludedDelivery = await makeDelivery(old, 'EXPORT-OUTSIDE', '2026-05-01');
    const item = await insert(
      `INSERT INTO contract_item (contract_id,seq_no,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at) VALUES (?,1,'虚构品牌','日期型号','日期测试',1,100,100,?,?)`,
      first,
      now,
      now,
    );
    const assetId = await insert(
      `INSERT INTO asset (source_type,contract_item_id,brand,brand_normalized,model,model_normalized,owner_organization_unit_id,installed_organization_unit_id,delivery_date,created_at,updated_at) VALUES ('our_contract',?,'虚构品牌','虚构品牌','日期型号','日期型号',?,?,'2026-06-01',?,?)`,
      item,
      customer,
      customer,
      now,
      now,
    );
    const caseId = await insert(
      `INSERT INTO service_case (case_no,asset_id,type,subject,problem_description,owner_account_id,reported_at,created_at,updated_at) VALUES ('SV250101991',?,'repair','虚构工单','虚构描述',?,'2026-06-01T00:00:00.000Z',?,?)`,
      assetId,
      admin.id,
      now,
      now,
    );
    for (const masked of [true, false]) {
      const result = await generate(
        admin.cookie,
        DATA_EXPORT_GROUPS.map((g) => g.key),
        masked,
        range,
      );
      expect(result.dateRange).toEqual(range);
      expect(objectRows(result, '合同').map((r) => r['合同编号'])).toEqual([first, last]);
      expect(objectRows(result, '合同').map((r) => r['合同单号'])).toEqual([
        'RD250101991',
        'RD251231992',
      ]);
      expect(objectRows(result, '合同产品').map((r) => r['合同明细编号'])).toContain(item);
      expect(objectRows(result, '实际回款').map((r) => r['到款编号'])).toEqual([
        cohortReceipt,
        periodReceipt,
      ]);
      expect(objectRows(result, '回款计划').map((r) => r['回款期次编号'])).toEqual([
        cohortPlan,
        oldPlan,
        duePlan,
      ]);
      expect(objectRows(result, '发货单').map((r) => r['发货单编号'])).toEqual([
        cohortDelivery,
        periodDelivery,
      ]);
      expect(objectRows(result, '设备台账').map((r) => r['设备编号'])).toContain(assetId);
      expect(objectRows(result, '售后工单').map((r) => r['工单编号'])).toContain(caseId);
      expect(objectRows(result, '客户机构')).not.toHaveLength(0);
      expect(objectRows(result, '联系人')).not.toHaveLength(0);
      expect(objectRows(result, '产品目录')).not.toHaveLength(0);
      const audit = await env.DB.prepare(
        "SELECT after_json FROM audit_log WHERE action='data_export.generate' ORDER BY id DESC LIMIT 1",
      ).first<{ after_json: string }>();
      expect(JSON.parse(audit!.after_json).dateRange).toEqual(range);
    }
    const all = await generate(admin.cookie, ['contracts'], false);
    expect(all.dateRange).toBeNull();
    expect(objectRows(all, '合同').map((r) => r['合同编号'])).toEqual(
      expect.arrayContaining([first, last, old, future, missing]),
    );
    const restricted = await generate(reader.cookie, ['contracts'], true, range);
    expect(sheet(restricted, '合同').columns).not.toContain('合同金额（元）');
    expect(objectRows(restricted, '合同参与机构').some((r) => r['参与角色'] === 'buyer')).toBe(
      false,
    );
    expect(objectRows(restricted, '合同参与机构').some((r) => r['参与角色'] === 'end_user')).toBe(
      true,
    );
    expect(JSON.stringify(restricted.identitySheets)).not.toContain('只对买方权限可见机构');
    // These outside-period records must not re-enter through a period-due plan or order.
    const receipts = await generate(admin.cookie, ['payments'], false, range);
    for (const id of [excludedReceipt, duePlanFutureReceipt])
      expect(objectRows(receipts, '实际回款').map((r) => r['到款编号'])).not.toContain(id);
    const deliveries = await generate(admin.cookie, ['delivery'], false, range);
    expect(objectRows(deliveries, '发货单').map((r) => r['发货单编号'])).not.toContain(
      excludedDelivery,
    );
  });

  it('filters procurement and inventory dates while retaining cross-period contract procurement', async () => {
    const range = dataExportDateRangeSchema.parse({
      startDate: '2025-01-01',
      endDate: '2025-12-31',
    });
    const supplierId = await insert(
      `INSERT INTO supplier (name,normalized_name,created_at,updated_at) VALUES ('虚构日期供应商','虚构日期供应商',?,?)`,
      now,
      now,
    );
    const signed = await insert(
      `INSERT INTO contract (contract_no,title,status,sign_date,amount_cents,owner_account_id,created_by_account_id,created_at,updated_at) VALUES ('RD250101987','采购日期合同','draft','2025-01-01',100,?,?,?,?)`,
      admin.id,
      admin.id,
      now,
      now,
    );
    const orders = [];
    for (const [i, date] of [
      '2024-01-01',
      '2025-01-01',
      '2026-01-01',
      '2026-02-01',
      '2024-02-01',
    ].entries())
      orders.push(
        await insert(
          `INSERT INTO purchase_order (order_no,supplier_id,owner_account_id,order_date,direct_contract_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`,
          `DATE-PO-${i}`,
          supplierId,
          admin.id,
          date,
          i === 3 ? signed : null,
          now,
          now,
        ),
      );
    const periodReceipt = await insert(
      `INSERT INTO goods_receipt (receipt_no,purchase_order_id,receipt_date,received_by_account_id,created_at,updated_at) VALUES ('DATE-GR-PERIOD',?,'2025-06-01',?,?,?)`,
      orders[0],
      admin.id,
      now,
      now,
    );
    const cohortReceipt = await insert(
      `INSERT INTO goods_receipt (receipt_no,purchase_order_id,receipt_date,received_by_account_id,created_at,updated_at) VALUES ('DATE-GR-COHORT',?,'2026-06-01',?,?,?)`,
      orders[3],
      admin.id,
      now,
      now,
    );
    await insert(
      `INSERT INTO delivery_order (delivery_no,contract_id,direct_purchase_order_id,created_at,updated_at) VALUES ('DATE-PO-DELIVERY',?,?,?,?)`,
      signed,
      orders[4],
      now,
      now,
    );
    const productId = (await env.DB.prepare('SELECT id FROM product ORDER BY id LIMIT 1').first<{
      id: number;
    }>())!.id;
    const openings = [];
    for (const date of ['2024-01-01', '2025-01-01', '2026-01-01'])
      openings.push(
        await insert(
          `INSERT INTO inventory_opening_balance (product_id,inventory_mode,quantity,unit_cost_cents,inbound_date,created_at,updated_at) VALUES (?,'serial',1,0,?,?,?)`,
          productId,
          date,
          now,
          now,
        ),
      );
    const result = await generate(admin.cookie, ['procurement', 'inventory'], false, range);
    expect(objectRows(result, '采购单').map((r) => r['采购单编号'])).toEqual([
      orders[0],
      orders[1],
      orders[3],
      orders[4],
    ]);
    expect(objectRows(result, '采购收货').map((r) => r['收货单编号'])).toEqual([
      periodReceipt,
      cohortReceipt,
    ]);
    expect(objectRows(result, '期初库存').map((r) => r['期初编号'])).toEqual([openings[1]]);
  });

  it('uses inclusive Beijing calendar days for timestamps and whole overlapping expense months', async () => {
    const times = [
      '2024-12-31T15:59:59.999Z',
      '2024-12-31T16:00:00.000Z',
      '2025-01-01T15:59:59.999Z',
      '2025-01-01T16:00:00.000Z',
    ];
    const activities = [];
    for (const time of times)
      activities.push(
        await insert(
          `INSERT INTO activity (type,occurred_at,subject,content,created_by_account_id,created_at,updated_at) VALUES ('note',?,'日期边界','虚构内容',?,?,?)`,
          time,
          admin.id,
          now,
          now,
        ),
      );
    await insert(
      `INSERT INTO monthly_operating_expense (expense_month,created_by_account_id,updated_by_account_id,created_at,updated_at) VALUES ('2025-01',?,?,?,?)`,
      admin.id,
      admin.id,
      now,
      now,
    );
    await insert(
      `INSERT INTO monthly_operating_expense (expense_month,created_by_account_id,updated_by_account_id,created_at,updated_at) VALUES ('2025-02',?,?,?,?)`,
      admin.id,
      admin.id,
      now,
      now,
    );
    const result = await generate(
      admin.cookie,
      ['work', 'expenses'],
      false,
      dataExportDateRangeSchema.parse({
        startDate: '2025-01-01',
        endDate: '2025-01-01',
      }),
    );
    expect(objectRows(result, '跟进记录概况').map((r) => r['跟进编号'])).toEqual(
      activities.slice(1, 3),
    );
    expect(objectRows(result, '经营费用').map((r) => r['费用月份'])).toEqual(['2025-01']);
  });
});
