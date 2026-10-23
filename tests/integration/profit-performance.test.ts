import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { profitContributionQuerySchema } from '@ruiding/shared';
import { ContractMarginService } from '../../api/src/modules/contract/contract-margin.service';
import { MonthlyProfitService } from '../../api/src/modules/contract/monthly-profit.service';
import { ProfitContributionService } from '../../api/src/modules/contract/profit-contribution.service';
import { ProcurementRepository } from '../../api/src/db/repositories/procurement.repository';
import { MonthlyProfitRepository } from '../../api/src/db/repositories/monthly-profit.repository';

const NOW = '2088-01-01T00:00:00.000Z';
const ADMIN = 9761;
const contractIds: number[] = [];
let orderId: number;
let firstPurchaseItemId: number;

async function insert(sql: string, ...params: (number | string | null)[]) {
  const row = await env.DB.prepare(`${sql} RETURNING id`)
    .bind(...params)
    .first<{ id: number }>();
  if (!row) throw new Error('测试资料创建失败');
  return row.id;
}

function observeReads() {
  const reads: Array<{ sql: string; params: unknown[] }> = [];
  function statement(
    source: D1PreparedStatement,
    sql: string,
    params: unknown[] = [],
  ): D1PreparedStatement {
    return new Proxy(source, {
      get(target, key) {
        if (key === 'bind')
          return (...values: unknown[]) => statement(target.bind(...values), sql, values);
        if (key === 'all' || key === 'first')
          return (...args: unknown[]) => {
            reads.push({ sql, params });
            return Reflect.apply(Reflect.get(target, key), target, args);
          };
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }
  const db = new Proxy(env.DB, {
    get(target, key) {
      if (key === 'prepare') return (sql: string) => statement(target.prepare(sql), sql);
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { db, reads };
}

describe('利润批读：有界查询、分组范围与费用分摊', () => {
  beforeAll(async () => {
    await env.DB.prepare(
      `INSERT INTO account
      (id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,
       display_name,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at)
      VALUES (?,'profit-perf','profit-perf','pbkdf2-sha256',1000,'s','h','性能测试',1,1,0,?,?,?)`,
    )
      .bind(ADMIN, NOW, NOW, NOW)
      .run();
    const supplierId = await insert(
      `INSERT INTO supplier (name,normalized_name,created_at,updated_at)
      VALUES ('利润性能供应商','利润性能供应商',?,?)`,
      NOW,
      NOW,
    );
    const products: number[] = [];
    for (const brand of ['PerfA', 'PerfB']) {
      products.push(
        await insert(
          `INSERT INTO product
        (brand,brand_normalized,model,model_normalized,name,category,inventory_mode,creates_customer_asset,created_at,updated_at)
        VALUES (?,?,'P','p','性能测试','测试','batch',1,?,?)`,
          brand,
          brand.toLowerCase(),
          NOW,
          NOW,
        ),
      );
    }
    orderId = await insert(
      `INSERT INTO purchase_order
      (order_no,supplier_id,currency,fx_rate,status,total_amount_cents,other_cost_cents,owner_account_id,created_at,updated_at)
      VALUES ('PERF-PO',?,'EUR',200000000,'ordered',145000,1450,?,?,?)`,
      supplierId,
      ADMIN,
      NOW,
      NOW,
    );
    const purchaseItems: number[] = [];
    for (const [index, quantity] of [2, 141].entries()) {
      purchaseItems.push(
        await insert(
          `INSERT INTO purchase_order_item
        (purchase_order_id,product_id,ordered_quantity,unit_price_cents,total_price_cents,currency,fx_rate,created_at,updated_at)
        VALUES (?,?,?,1000,?,?,200000000,?,?)`,
          orderId,
          products[index]!,
          quantity,
          quantity * 1000,
          index === 0 ? 'EUR' : 'CNY',
          NOW,
          NOW,
        ),
      );
    }
    firstPurchaseItemId = purchaseItems[0]!;
    const receipt = await insert(
      `INSERT INTO goods_receipt
      (receipt_no,purchase_order_id,receipt_date,status,received_by_account_id,created_at,updated_at)
      VALUES ('PERF-GR',?,'2088-01-01','confirmed',?,?,?)`,
      orderId,
      ADMIN,
      NOW,
      NOW,
    );
    const batches: number[] = [];
    for (const [index, quantity] of [2, 141].entries()) {
      const receiptItem = await insert(
        `INSERT INTO goods_receipt_item
        (goods_receipt_id,purchase_order_item_id,quantity,quality_status,inventory_mode,created_at,updated_at)
        VALUES (?,?,?,'qualified','batch',?,?)`,
        receipt,
        purchaseItems[index]!,
        quantity,
        NOW,
        NOW,
      );
      batches.push(
        await insert(
          `INSERT INTO inventory_batch
        (batch_no,product_id,on_hand_quantity,receipt_item_id,inbound_date,created_at,updated_at)
        VALUES (?,?,?,?,'2088-01-01',?,?)`,
          `PERF-B${index}`,
          products[index]!,
          quantity,
          receiptItem,
          NOW,
          NOW,
        ),
      );
    }
    for (let index = 0; index < 143; index++) {
      const productIndex = index < 2 ? 0 : 1;
      const id = await insert(
        `INSERT INTO contract
        (contract_no,title,status,amount_cents,actual_amount_cents,owner_account_id,created_by_account_id,sign_date,created_at,updated_at)
        VALUES (?,'性能测试','performing',20000,20000,?,?,'2088-01-01',?,?)`,
        `RD880101${String(index + 1).padStart(3, '0')}`,
        ADMIN,
        ADMIN,
        NOW,
        NOW,
      );
      contractIds.push(id);
      const item = await insert(
        `INSERT INTO contract_item
        (contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at)
        VALUES (?,1,?,?,'P','测试',1,20000,20000,?,?)`,
        id,
        products[productIndex]!,
        productIndex === 0 ? 'PerfA' : 'PerfB',
        NOW,
        NOW,
      );
      await env.DB.prepare(
        `INSERT INTO supply_allocation
        (contract_item_id,allocation_source_type,inventory_batch_id,allocated_quantity,status,created_at,updated_at)
        VALUES (?,'on_hand_batch',?,1,'active',?,?)`,
      )
        .bind(item, batches[productIndex]!, NOW, NOW)
        .run();
    }
  });

  it('143份合同共享采购单：14条业务SQL及一次参数读取，保持外币、整单分摊和单合同结果一致', async () => {
    const { db, reads } = observeReads();
    const result = await new ContractMarginService(db).getBreakdowns([
      ...contractIds,
      contractIds[0]!,
    ]);
    expect(result.size).toBe(143);
    expect(reads.filter((read) => read.sql.includes('FROM system_setting'))).toHaveLength(1);
    expect(reads.filter((read) => !read.sql.includes('FROM system_setting'))).toHaveLength(14);
    expect(Math.max(...reads.map((read) => read.params.length))).toBeLessThanOrEqual(80);
    expect(result.get(contractIds[0]!)?.margin).toMatchObject({
      knownCostCents: 2020,
      status: 'estimated',
    });
    expect(result.get(contractIds[2]!)?.margin.knownCostCents).toBe(1010);
    const legacyDetail = await new ProcurementRepository(env.DB).findPurchaseOrderById(orderId);
    expect(legacyDetail.items.map((item) => item.landed_unit_cost_cents)).toEqual([2020, 1010]);
    expect(await new ContractMarginService(env.DB).getBreakdown(contractIds[0]!)).toEqual(
      result.get(contractIds[0]!),
    );
    expect(
      (await new MonthlyProfitService(db).get({ month: '2088-01', page: 1, pageSize: 20 })).total,
    ).toBe(143);
  });

  it('分组明细只核算该分组涉及的完整合同，不重算另外141份合同', async () => {
    const { db, reads } = observeReads();
    const result = await new ProfitContributionService(db).details(
      profitContributionQuerySchema.parse({
        dimension: 'brand',
        startMonth: '2088-01',
        endMonth: '2088-01',
        groupKey: 'brand:perfa',
      }),
    );
    expect(result.total).toBe(2);
    expect(result.items.every((item) => item.productCostCents === 2020)).toBe(true);
    const contractsRead = reads.filter(
      (read) => read.sql.includes('SELECT c.*,') && read.sql.includes('missing_items'),
    );
    expect(contractsRead).toHaveLength(1);
    expect(contractsRead[0]!.params).toEqual(contractIds.slice(0, 2));
    expect(reads.filter((read) => read.sql.includes('FROM system_setting'))).toHaveLength(1);
    expect(reads.filter((read) => !read.sql.includes('FROM system_setting'))).toHaveLength(11);
  });

  it('后续采购改价直接生效，不保留跨请求缓存', async () => {
    const service = new ContractMarginService(env.DB);
    expect((await service.get(contractIds[0]!)).knownCostCents).toBe(2020);
    await env.DB.prepare('UPDATE purchase_order_item SET unit_price_cents=2000 WHERE id=?')
      .bind(firstPurchaseItemId)
      .run();
    expect((await service.get(contractIds[0]!)).knownCostCents).toBeGreaterThan(4000);
    await env.DB.prepare('UPDATE purchase_order_item SET unit_price_cents=1000 WHERE id=?')
      .bind(firstPurchaseItemId)
      .run();
  });

  it('月份编号范围保留2000/2099年、跨年及无可归属年份语义', async () => {
    const ids = [];
    for (const number of [
      'RD000101991',
      'RD991231991',
      'RD891231991',
      'RD900101991',
      'RD000001991',
      'RD999999991',
    ]) {
      ids.push(
        await insert(
          `INSERT INTO contract
        (contract_no,title,status,amount_cents,actual_amount_cents,owner_account_id,created_by_account_id,sign_date,created_at,updated_at)
        VALUES (?,'月份边界','performing',0,0,?,?,'2088-01-01',?,?)`,
          number,
          ADMIN,
          ADMIN,
          NOW,
          NOW,
        ),
      );
    }
    const repo = new MonthlyProfitRepository(env.DB);
    expect((await repo.contracts('1999-12', '2000-01')).map((row) => row.id)).toEqual([
      ids[0],
      ids[4],
    ]);
    expect((await repo.contracts('2099-12', '2100-01')).map((row) => row.id)).toEqual([
      ids[5],
      ids[1],
    ]);
    expect((await repo.contracts('2089-12', '2090-01')).map((row) => row.id)).toEqual([
      ids[3],
      ids[2],
    ]);
    expect(await repo.contracts('1999-01', '1999-12')).toEqual([]);
    expect(await repo.contracts('2100-01', '2100-12')).toEqual([]);
  });
});
