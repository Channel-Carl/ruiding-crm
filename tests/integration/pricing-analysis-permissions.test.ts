import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PricingAnalysisResult, ProcurementCostAnalysisResult } from '@ruiding/shared';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { sha256Hex } from '../../api/src/lib/crypto';

const NOW = '2026-10-24T00:00:00.000Z';
const ADMIN = 98871;
const NONE = 98872;
const SALES = 98873;
const REPORT = 98874;
const PURCHASE = 98875;
const BUYER = '价格权限测试隐藏买方';
const END_USER = '价格权限测试使用单位';
let buyerOnlyContract: number;
let endUserContract: number;
let productId: number;

async function insert(sql: string, ...values: (number | string | null)[]) {
  const row = await env.DB.prepare(`${sql} RETURNING id`)
    .bind(...values)
    .first<{ id: number }>();
  if (!row) throw new Error('权限测试资料未创建');
  return row.id;
}

async function call(path: string, accountId?: number) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://localhost/api/v1${path}`, {
      headers: accountId
        ? { Cookie: `${SESSION_COOKIE_NAME}=pricing-permission-${accountId}` }
        : {},
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

describe('价格分析模块及买方字段权限', () => {
  beforeAll(async () => {
    for (const id of [ADMIN, NONE, SALES, REPORT, PURCHASE]) {
      await insert(
        `INSERT INTO account (id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,display_name,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at)
         VALUES (?,?,?,'pbkdf2-sha256',1000,'s','h','价格权限测试账号',?,1,0,?,?,?)`,
        id,
        `pricing-permission-${id}`,
        `pricing-permission-${id}`,
        id === ADMIN ? 1 : 0,
        NOW,
        NOW,
        NOW,
      );
      await env.DB.prepare(
        `INSERT INTO session (account_id,token_hash,expires_at,absolute_expires_at,created_at,last_seen_at)
         VALUES (?,?,'2099-01-01T00:00:00Z','2099-01-01T00:00:00Z',?,?)`,
      )
        .bind(id, await sha256Hex(`pricing-permission-${id}`), NOW, NOW)
        .run();
    }
    for (const [id, module] of [
      [SALES, 'contract'],
      [REPORT, 'monthly_profit'],
      [PURCHASE, 'procurement'],
    ] as const) {
      await env.DB.prepare(
        `INSERT INTO account_permission (account_id,module,can_view,can_view_contract_amount,can_view_contract_buyer,updated_at,updated_by_account_id)
         VALUES (?,?,1,?,0,?,?)`,
      )
        .bind(id, module, module === 'contract' ? 1 : 0, NOW, ADMIN)
        .run();
    }
    productId = await insert(
      `INSERT INTO product (name,brand,brand_normalized,model,model_normalized,category,created_at,updated_at)
       VALUES ('权限测试产品','Permission','permission','ACL-1','acl-1','instrument',?,?)`,
      NOW,
      NOW,
    );
    const buyerId = await insert(
      `INSERT INTO organization_unit (name,normalized_name,type,created_at,updated_at) VALUES (?,?,'enterprise',?,?)`,
      BUYER,
      BUYER,
      NOW,
      NOW,
    );
    const endUserId = await insert(
      `INSERT INTO organization_unit (name,normalized_name,type,created_at,updated_at) VALUES (?,?,'laboratory',?,?)`,
      END_USER,
      END_USER,
      NOW,
      NOW,
    );
    for (const [seq, amount] of [
      [991, 100000],
      [992, 200000],
    ] as const) {
      const id = await insert(
        `INSERT INTO contract (contract_no,title,status,sign_date,amount_cents,actual_amount_cents,owner_account_id,created_by_account_id,created_at,updated_at)
         VALUES (?,'价格权限测试合同','signed','2026-10-24',?,?, ?,?,?,?)`,
        `RD261024${seq}`,
        amount,
        amount,
        ADMIN,
        ADMIN,
        NOW,
        NOW,
      );
      await insert(
        `INSERT INTO contract_party (contract_id,organization_unit_id,role,name_snapshot,created_at,updated_at) VALUES (?,?,'buyer',?,?,?)`,
        id,
        buyerId,
        BUYER,
        NOW,
        NOW,
      );
      await insert(
        `INSERT INTO contract_item (contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at)
         VALUES (?,1,?,'Permission','ACL-1','权限测试主机',1,?,?,?,?)`,
        id,
        productId,
        amount,
        amount,
        NOW,
        NOW,
      );
      if (seq === 991) buyerOnlyContract = id;
      else {
        endUserContract = id;
        await insert(
          `INSERT INTO contract_party (contract_id,organization_unit_id,role,name_snapshot,created_at,updated_at) VALUES (?,?,'end_user',?,?,?)`,
          id,
          endUserId,
          END_USER,
          NOW,
          NOW,
        );
      }
    }
    const supplierId = await insert(
      `INSERT INTO supplier (name,normalized_name,created_at,updated_at) VALUES ('权限测试供应商','权限测试供应商',?,?)`,
      NOW,
      NOW,
    );
    const orderId = await insert(
      `INSERT INTO purchase_order (order_no,supplier_id,currency,fx_rate,status,total_amount_cents,other_cost_cents,owner_account_id,order_date,is_direct_ship,row_version,created_at,updated_at)
       VALUES ('ACL-20261024',?,'CNY',100000000,'ordered',50000,0,?,'2026-10-24',0,1,?,?)`,
      supplierId,
      ADMIN,
      NOW,
      NOW,
    );
    await insert(
      `INSERT INTO purchase_order_item (purchase_order_id,product_id,ordered_quantity,cancelled_quantity,unit_price_cents,total_price_cents,currency,fx_rate,created_at,updated_at)
       VALUES (?,?,1,0,50000,50000,'CNY',100000000,?,?)`,
      orderId,
      productId,
      NOW,
      NOW,
    );
  });

  it('采购分析拒绝匿名、无模块权限及只有合同查看权限的账号', async () => {
    expect((await call('/procurement-cost-analysis')).status).toBe(401);
    for (const id of [NONE, SALES, REPORT]) {
      expect((await call('/procurement-cost-analysis', id)).status).toBe(403);
    }
  });

  it('只有采购查看权可以读取成本，不能读取销售成交分析', async () => {
    const response = await call(`/procurement-cost-analysis?productId=${productId}`, PURCHASE);
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as { data: ProcurementCostAnalysisResult };
    expect(data.items).toHaveLength(1);
    expect(data.items[0]).toMatchObject({
      supplierName: '权限测试供应商',
      originalUnitPriceCents: 50000,
    });
    expect((await call('/pricing-analysis', PURCHASE)).status).toBe(403);
  });

  it('关闭买方字段时，原合同隐藏买方，RFM和成交价买方视角均拒绝', async () => {
    const detail = await call(`/contracts/${buyerOnlyContract}`, SALES);
    expect(detail.status).toBe(200);
    const body = (await detail.json()) as { data: { parties: { role: string }[] } };
    expect(body.data.parties.some((party) => party.role === 'buyer')).toBe(false);
    expect((await call('/customer-rfm?partyRole=buyer', SALES)).status).toBe(403);
    expect((await call('/pricing-analysis?customerRole=buyer', SALES)).status).toBe(403);
  });

  it('默认视角仅保留可读最终用户，汇总、散点及明细不包含买方回退', async () => {
    const response = await call(`/pricing-analysis?productId=${productId}`, SALES);
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as { data: PricingAnalysisResult };
    expect(data.total).toBe(1);
    expect(data.summary.totalAmountCents).toBe(200000);
    expect(data.items[0]).toMatchObject({
      contractId: endUserContract,
      customerName: END_USER,
      customerRole: 'end_user',
    });
    expect(data.scatterPoints.map((point) => point.contractId)).toEqual([endUserContract]);
    expect(JSON.stringify(data)).not.toContain(BUYER);
  });

  it('隐藏买方不参与搜索或搜索后的统计', async () => {
    const response = await call(
      `/pricing-analysis?productId=${productId}&q=${encodeURIComponent(BUYER)}`,
      SALES,
    );
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as { data: PricingAnalysisResult };
    expect(data.total).toBe(0);
    expect(data.summary.totalAmountCents).toBe(0);
    expect(data.scatterPoints).toEqual([]);
  });

  it('管理员保留买方视角和缺最终用户时的既有回退', async () => {
    for (const suffix of ['', '&customerRole=buyer']) {
      const response = await call(`/pricing-analysis?productId=${productId}${suffix}`, ADMIN);
      expect(response.status).toBe(200);
      const { data } = (await response.json()) as { data: PricingAnalysisResult };
      expect(data.total).toBe(2);
      expect(data.summary.totalAmountCents).toBe(300000);
      expect(data.items.find((item) => item.contractId === buyerOnlyContract)?.customerName).toBe(
        BUYER,
      );
    }
  });

  it('采购权限撤销后同一会话立即拒绝访问', async () => {
    await env.DB.prepare(
      `UPDATE account_permission SET can_view=0 WHERE account_id=? AND module='procurement'`,
    )
      .bind(PURCHASE)
      .run();
    try {
      expect((await call('/procurement-cost-analysis', PURCHASE)).status).toBe(403);
    } finally {
      await env.DB.prepare(
        `UPDATE account_permission SET can_view=1 WHERE account_id=? AND module='procurement'`,
      )
        .bind(PURCHASE)
        .run();
    }
  });

  it('普通账号买方权限开通及撤销均作用于同一会话', async () => {
    await env.DB.prepare(
      `UPDATE account_permission SET can_view_contract_buyer=1 WHERE account_id=? AND module='contract'`,
    )
      .bind(SALES)
      .run();
    try {
      const response = await call(
        `/pricing-analysis?productId=${productId}&customerRole=buyer`,
        SALES,
      );
      expect(response.status).toBe(200);
      const { data } = (await response.json()) as { data: PricingAnalysisResult };
      expect(data.total).toBe(2);
    } finally {
      await env.DB.prepare(
        `UPDATE account_permission SET can_view_contract_buyer=0 WHERE account_id=? AND module='contract'`,
      )
        .bind(SALES)
        .run();
    }
    expect((await call('/pricing-analysis?customerRole=buyer', SALES)).status).toBe(403);
  });

  it('独立月报查看权仍可读月报及贡献，不授予原合同或价格分析', async () => {
    expect((await call(`/contracts/${buyerOnlyContract}`, REPORT)).status).toBe(403);
    expect((await call('/pricing-analysis', REPORT)).status).toBe(403);
    expect((await call('/monthly-profit?month=2026-10', REPORT)).status).toBe(200);
    expect(
      (await call('/profit-contribution?startMonth=2026-10&endMonth=2026-10', REPORT)).status,
    ).toBe(200);
  });
});
