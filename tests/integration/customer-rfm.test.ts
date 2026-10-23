import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { customerRfmQuerySchema, type CustomerRfmReport } from '@ruiding/shared';
import worker from '../../api/src/index';
import { CustomerRfmService } from '../../api/src/modules/contract/customer-rfm.service';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { sha256Hex } from '../../api/src/lib/crypto';

const NOW = '2026-10-22T00:00:00.000Z';
const ADMIN = 9860;
const READER = 9861;
const NO_AMOUNT = 9862;
const REPORT_ONLY = 9863;
let lab: number;
let other: number;
let old: number;
let buyer: number;
let currentContract: number;
let seq = 0;
const query = (extra: Record<string, unknown> = {}) =>
  customerRfmQuerySchema.parse({ startDate: '2026-10-01', endDate: '2026-10-22', ...extra });

async function insert(sql: string, ...params: (string | number | null)[]) {
  const row = await env.DB.prepare(`${sql} RETURNING id`)
    .bind(...params)
    .first<{ id: number }>();
  if (!row) throw new Error('RFM 测试资料未创建');
  return row.id;
}
async function organization(name: string, parent: number | null = null) {
  return insert(
    `INSERT INTO organization_unit (name,normalized_name,type,parent_id,created_at,updated_at) VALUES (?,?,'laboratory',?,?,?)`,
    name,
    name,
    parent,
    NOW,
    NOW,
  );
}
async function contract(
  date: string,
  amount: number,
  endUsers: number[],
  buyers: number[],
  status = 'performing',
  archived = false,
) {
  const id = await insert(
    `INSERT INTO contract (contract_no,title,status,sign_date,amount_cents,actual_amount_cents,owner_account_id,created_by_account_id,cancelled_reason,archived_at,created_at,updated_at)
    VALUES (?,'RFM 测试合同',?,?,?,?,?,?,?,?,?,?)`,
    `RD260101${String(++seq).padStart(3, '0')}`,
    status,
    date,
    amount,
    7,
    ADMIN,
    ADMIN,
    status === 'cancelled' ? '测试取消' : null,
    archived ? NOW : null,
    NOW,
    NOW,
  );
  for (const [role, ids] of [
    ['end_user', endUsers],
    ['buyer', buyers],
  ] as const) {
    for (const org of ids)
      await env.DB.prepare(
        `INSERT INTO contract_party (contract_id,organization_unit_id,role,name_snapshot,created_at,updated_at) VALUES (?,?,?,'测试快照',?,?)`,
      )
        .bind(id, org, role, NOW, NOW)
        .run();
  }
  return id;
}
async function request(params: Record<string, unknown> = {}, accountId?: number, detail = false) {
  const search = new URLSearchParams(
    Object.entries({ startDate: '2026-10-01', endDate: '2026-10-22', ...params }).map(
      ([key, value]) => [key, String(value)],
    ),
  );
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://localhost/api/v1/customer-rfm${detail ? '/details' : ''}?${search}`, {
      headers: accountId ? { Cookie: `${SESSION_COOKIE_NAME}=rfm-token-${accountId}` } : {},
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

describe('客户 RFM：整体合同金额、角色切换、可调阈值和权限', () => {
  beforeAll(async () => {
    vi.setSystemTime(new Date(NOW));
    for (const id of [ADMIN, READER, NO_AMOUNT, REPORT_ONLY]) {
      await env.DB.prepare(
        `INSERT INTO account (id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,display_name,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at)
        VALUES (?,?,?,'pbkdf2-sha256',1000,'s','h','RFM 测试',?,1,0,?,?,?)`,
      )
        .bind(id, `rfm-${id}`, `rfm-${id}`, id === ADMIN ? 1 : 0, NOW, NOW, NOW)
        .run();
      await env.DB.prepare(
        `INSERT INTO session (account_id,token_hash,expires_at,absolute_expires_at,created_at,last_seen_at) VALUES (?,?,'2028-01-01T00:00:00Z','2028-01-01T00:00:00Z',?,?)`,
      )
        .bind(id, await sha256Hex(`rfm-token-${id}`), NOW, NOW)
        .run();
      if (id !== ADMIN)
        await env.DB.prepare(
          `INSERT INTO account_permission (account_id,module,can_view,can_view_contract_amount,can_view_contract_buyer,updated_at,updated_by_account_id)
        VALUES (?,?,1,?,0,?,?)`,
        )
          .bind(
            id,
            id === REPORT_ONLY ? 'monthly_profit' : 'contract',
            id === READER ? 1 : 0,
            NOW,
            ADMIN,
          )
          .run();
    }
    const root = await organization('RFM 测试大学');
    lab = await organization('RFM 测试实验室', root);
    other = await organization('RFM 其他实验室', root);
    old = await organization('RFM 历史客户');
    buyer = await organization('RFM 采购公司');
    const olderBuyer = await organization('RFM 历史买方');
    const september = await contract('2026-09-30', 1_000_000, [lab], [buyer]);
    currentContract = await contract('2026-10-01', 2_000_000, [lab], [buyer], 'completed', true);
    await contract('2025-05-28', 500_000, [lab], [buyer]);
    await contract('2025-04-30', 500_000, [old], [olderBuyer]);
    await contract('2026-10-10', 300_000, [], [buyer]);
    await contract('2026-10-11', 400_000, [lab, other], [buyer]);
    await contract('2026-10-17', 250_000, [other], []);
    await contract('2026-10-18', 99_000_000, [lab], [buyer], 'draft');
    await contract('2026-10-19', 99_000_000, [lab], [buyer], 'cancelled');
    await contract('2026-10-23', 99_000_000, [lab], [buyer]);
    for (const line of [1, 2])
      await env.DB.prepare(
        `INSERT INTO contract_item (contract_id,seq_no,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at)
      VALUES (?,?,'未关联','测试型号','测试',1,500000,500000,?,?)`,
      )
        .bind(september, line, NOW, NOW)
        .run();
    const installment = await insert(
      `INSERT INTO payment_installment (contract_id,seq_no,name,due_date,amount_cents,created_at,updated_at) VALUES (?,1,'测试期次','2026-10-01',1000000,?,?)`,
      september,
      NOW,
      NOW,
    );
    for (const amount of [100_000, 200_000])
      await env.DB.prepare(
        `INSERT INTO payment_receipt (payment_installment_id,received_date,amount_cents,method,created_by_account_id,created_at)
      VALUES (?,'2026-10-01',?,'bank_transfer',?,?)`,
      )
        .bind(installment, amount, ADMIN, NOW)
        .run();
  });
  afterAll(() => vi.useRealTimers());

  it('按签约日与整体合同金额统计，不依赖产品关联、合同号月份或实际合同额', async () => {
    const result = await new CustomerRfmService(env.DB).get(query());
    const customer = result.points.find((row) => row.customerId === lab)!;
    expect(customer).toMatchObject({
      frequency: 1,
      monetaryCents: 2_000_000,
      lastSignDate: '2026-10-01',
      recencyDays: 21,
      organizationPath: 'RFM 测试大学 / RFM 测试实验室',
    });
    expect(result.summary).toMatchObject({
      customerCount: 3,
      contractCount: 2,
      monetaryCents: 2_250_000,
    });
  });
  it('多明细、多笔回款不放大 F/M，合法归档合同仍纳入', async () => {
    const result = await new CustomerRfmService(env.DB).get(query({ startDate: '2026-09-01' }));
    expect(result.points.find((row) => row.customerId === lab)).toMatchObject({
      frequency: 2,
      monetaryCents: 3_000_000,
    });
  });
  it('缺角色和多机构共同归属单列，不自动回退或复制金额', async () => {
    const result = await new CustomerRfmService(env.DB).get(query());
    expect(result.coverage).toEqual({
      firstSignDate: '2025-04-30',
      historicalContractCount: 7,
      missingRoleContractCount: 1,
      ambiguousRoleContractCount: 1,
      excludedPeriodAmountCents: 700_000,
    });
    expect(result.points.find((row) => row.customerId === other)?.monetaryCents).toBe(250_000);
  });
  it('买方切换使用同一份合同事实重新聚合，保持独立总体', async () => {
    const result = await new CustomerRfmService(env.DB).get(query({ partyRole: 'buyer' }));
    expect(result.points.find((row) => row.customerId === buyer)).toMatchObject({
      frequency: 3,
      monetaryCents: 2_700_000,
    });
    expect(result.coverage).toMatchObject({
      missingRoleContractCount: 1,
      ambiguousRoleContractCount: 0,
      excludedPeriodAmountCents: 250_000,
    });
    expect(result.points.some((row) => row.customerId === lab)).toBe(false);
  });
  it('窗口外历史客户保留 R，F/M 为零且不被判为流失', async () => {
    const result = await new CustomerRfmService(env.DB).get(query());
    expect(result.points.find((row) => row.customerId === old)).toMatchObject({
      lastSignDate: '2025-04-30',
      frequency: 0,
      monetaryCents: 0,
      segment: 'no_period_orders',
    });
  });
  it('可调阈值边界包含等值，调整后分群与汇总一致', async () => {
    const service = new CustomerRfmService(env.DB);
    const exact = await service.get(
      query({ recentDays: 21, frequentCount: 1, highAmountCents: 2_000_000 }),
    );
    expect(exact.points.find((row) => row.customerId === lab)?.segment).toBe('111');
    const changed = await service.get(
      query({ recentDays: 20, frequentCount: 1, highAmountCents: 2_000_000, segment: '011' }),
    );
    expect(changed.points.map((row) => row.customerId)).toEqual([lab]);
    expect(changed.summary.monetaryCents).toBe(2_000_000);
    const multi = await service.get(
      query({
        recentDays: 20,
        frequentCount: 1,
        highAmountCents: 2_000_000,
        segment: '011,no_period_orders',
      }),
    );
    expect(multi.points.map((row) => row.customerId).sort()).toEqual([lab, old].sort());
    expect(multi.allPoints.length).toBeGreaterThanOrEqual(3);
  });
  it('搜索机构路径、分页与全体图表保持同一统计集合', async () => {
    const result = await new CustomerRfmService(env.DB).get(
      query({ q: '测试大学', pageSize: 1, page: 2 }),
    );
    expect(result.total).toBe(2);
    expect(result.points).toHaveLength(2);
    expect(result.items).toHaveLength(1);
    expect(result.summary.monetaryCents).toBe(2_250_000);
  });
  it('合同下钻与观察期 F/M 一致，不披露实际合同额', async () => {
    const result = await new CustomerRfmService(env.DB).details({ ...query(), customerId: lab });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ id: currentContract, amountCents: 2_000_000 });
    expect(result.items[0]).not.toHaveProperty('actualAmountCents');
  });
  it('服务端检查登录、合同和金额权限，买方在汇总与下钻都独立检查', async () => {
    expect((await request()).status).toBe(401);
    expect((await request({}, NO_AMOUNT)).status).toBe(403);
    expect((await request({}, REPORT_ONLY)).status).toBe(403);
    expect((await request({}, READER)).status).toBe(200);
    expect((await request({ partyRole: 'buyer' }, READER)).status).toBe(403);
    expect((await request({ partyRole: 'buyer', customerId: buyer }, READER, true)).status).toBe(
      403,
    );
    const response = await request({ partyRole: 'buyer' }, ADMIN);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: CustomerRfmReport };
    expect(body.data.summary.monetaryCents).toBe(2_700_000);
  });
  it('拒绝非法角色、阈值和日期，包括未来截止日', async () => {
    for (const params of [
      { partyRole: 'payer' },
      { recentDays: 0 },
      { frequentCount: 0 },
      { highAmountCents: -1 },
      { endDate: '2026-02-30' },
      { startDate: '2026-11-01' },
      { endDate: '2026-10-23' },
    ]) {
      expect((await request(params, ADMIN)).status).toBe(422);
    }
  });
  it('支持表格按最近成交日、R、F、M、分群多维度升降序排序', async () => {
    const service = new CustomerRfmService(env.DB);
    const resR_Asc = await service.get(query({ sortBy: 'recencyDays', sortOrder: 'ascending' }));
    expect(resR_Asc.items.length).toBeGreaterThan(1);
    for (let i = 1; i < resR_Asc.items.length; i++) {
      expect(resR_Asc.items[i].recencyDays).toBeGreaterThanOrEqual(
        resR_Asc.items[i - 1].recencyDays,
      );
    }
    const resR_Desc = await service.get(query({ sortBy: 'recencyDays', sortOrder: 'descending' }));
    for (let i = 1; i < resR_Desc.items.length; i++) {
      expect(resR_Desc.items[i].recencyDays).toBeLessThanOrEqual(
        resR_Desc.items[i - 1].recencyDays,
      );
    }
    const resM_Asc = await service.get(query({ sortBy: 'monetaryCents', sortOrder: 'ascending' }));
    for (let i = 1; i < resM_Asc.items.length; i++) {
      expect(resM_Asc.items[i].monetaryCents).toBeGreaterThanOrEqual(
        resM_Asc.items[i - 1].monetaryCents,
      );
    }
    const resM_Desc = await service.get(
      query({ sortBy: 'monetaryCents', sortOrder: 'descending' }),
    );
    for (let i = 1; i < resM_Desc.items.length; i++) {
      expect(resM_Desc.items[i].monetaryCents).toBeLessThanOrEqual(
        resM_Desc.items[i - 1].monetaryCents,
      );
    }
  });
});
