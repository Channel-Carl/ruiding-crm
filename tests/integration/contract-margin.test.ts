import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { ContractMarginService } from '../../api/src/modules/contract/contract-margin.service';
import { MonthlyProfitService } from '../../api/src/modules/contract/monthly-profit.service';
import type { MonthlyExpenseInput, MonthlyProfit } from '@ruiding/shared';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { sha256Hex } from '../../api/src/lib/crypto';

const NOW = '2026-09-25T00:00:00.000Z';
const ADMIN = 8950;
const VIEWER = 8951;
const PROFIT_READER = 8952;
let sequence = 0;

async function insert(sql: string, ...values: (number | string | null)[]) {
  const row = await env.DB.prepare(`${sql} RETURNING id`)
    .bind(...values)
    .first<{ id: number }>();
  if (!row) throw new Error('测试资料未创建');
  return row.id;
}

async function seedContract(quantity = 3, amount = 60000, numberMonth = '2026-09') {
  const key = `MARGIN-${++sequence}`;
  const productId = await insert(
    `INSERT INTO product
    (brand, brand_normalized, model, model_normalized, name, category, inventory_mode,
     unit, creates_customer_asset, is_active, row_version, created_at, updated_at)
    VALUES ('TEST','test',?,?,'毛利测试产品','测试','batch','件',0,1,1,?,?)`,
    key,
    key,
    NOW,
    NOW,
  );
  const contractId = await insert(
    `INSERT INTO contract
    (contract_no,title,status,amount_cents,actual_amount_cents,owner_account_id,
     created_by_account_id,sign_date,row_version,created_at,updated_at)
    VALUES (?,'毛利测试合同','performing',999999,?,?,?,'2026-09-01',1,?,?)`,
    `RD${numberMonth.slice(2, 4)}${numberMonth.slice(5, 7)}25${String(sequence).padStart(3, '0')}`,
    amount,
    ADMIN,
    ADMIN,
    NOW,
    NOW,
  );
  const itemId = await insert(
    `INSERT INTO contract_item
    (contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,
     unit_price_cents,amount_cents,created_at,updated_at)
    VALUES (?,1,?,'TEST',?,'毛利测试',?,20000,?, ?,?)`,
    contractId,
    productId,
    key,
    quantity,
    quantity * 20000,
    NOW,
    NOW,
  );
  return { contractId, itemId, productId };
}

async function batch(
  productId: number,
  unitCost: number,
  quantity = 10,
  receiptId: number | null = null,
) {
  return insert(
    `INSERT INTO inventory_batch
    (batch_no,product_id,on_hand_quantity,allocated_quantity,inbound_cost_cents,receipt_item_id,inbound_date,created_at,updated_at)
    VALUES (?,?,?,0,?,?,'2026-09-25',?,?)`,
    `MARGIN-BATCH-${++sequence}`,
    productId,
    quantity,
    unitCost,
    receiptId,
    NOW,
    NOW,
  );
}

async function allocate(itemId: number, batchId: number, quantity: number) {
  return insert(
    `INSERT INTO supply_allocation
    (contract_item_id,allocation_source_type,inventory_batch_id,allocated_quantity,status,created_at,updated_at)
    VALUES (?,'on_hand_batch',?,?,'active',?,?)`,
    itemId,
    batchId,
    quantity,
    NOW,
    NOW,
  );
}

async function ship(
  contractId: number,
  itemId: number,
  shippedDate: string,
  parts: { batchId: number; quantity: number }[],
  recordedQuantity?: number,
) {
  const deliveryId = await insert(
    `INSERT INTO delivery_order
    (delivery_no,contract_id,status,shipped_date,created_at,updated_at)
    VALUES (?,?,'shipped',?,?,?)`,
    `MARGIN-DEL-${++sequence}`,
    contractId,
    shippedDate,
    NOW,
    NOW,
  );
  // 重现旧代码：发货行仅保存首批次，但出库流水记录所有实际批次。
  await insert(
    `INSERT INTO delivery_item
    (delivery_order_id,contract_item_id,inventory_batch_id,quantity,cost_cents,created_at,updated_at)
    VALUES (?,?,?,?,0,?,?)`,
    deliveryId,
    itemId,
    parts[0]?.batchId ?? null,
    recordedQuantity ?? parts.reduce((sum, part) => sum + part.quantity, 0),
    NOW,
    NOW,
  );
  for (const part of parts) {
    await insert(
      `INSERT INTO inventory_movement
      (movement_type,inventory_batch_id,quantity,from_custody_status,to_custody_status,
       reference_type,reference_id,created_by_account_id,created_at)
      VALUES ('issue',?,?,'company','customer','delivery_order',?,?,?)`,
      part.batchId,
      part.quantity,
      deliveryId,
      ADMIN,
      NOW,
    );
  }
  return deliveryId;
}

/** 序列号实物现货：custody 传 customer 表示已发出、不再代表未发供应。 */
async function serialItem(productId: number, receiptItemId: number | null, custody: string) {
  const key = `MARGIN-SN-${++sequence}`;
  return insert(
    `INSERT INTO inventory_item
    (brand,model,serial_no,normalized_serial_no,product_id,custody_status,ownership,inbound_date,
     inbound_cost_cents,receipt_item_id,created_at,updated_at)
    VALUES ('TEST','serial',?,?,?,?,?,'2026-09-01',0,?,?,?)`,
    key,
    key,
    productId,
    custody,
    custody,
    receiptItemId,
    NOW,
    NOW,
  );
}

async function allocateItem(itemId: number, inventoryId: number, quantity: number) {
  return insert(
    `INSERT INTO supply_allocation
    (contract_item_id,allocation_source_type,inventory_item_id,allocated_quantity,status,created_at,updated_at)
    VALUES (?,'on_hand_item',?,?,'active',?,?)`,
    itemId,
    inventoryId,
    quantity,
    NOW,
    NOW,
  );
}

async function shipSerial(
  contractId: number,
  itemId: number,
  inventoryId: number,
  shippedDate: string,
) {
  const deliveryId = await insert(
    `INSERT INTO delivery_order
    (delivery_no,contract_id,status,shipped_date,created_at,updated_at)
    VALUES (?,?,'shipped',?,?,?)`,
    `MARGIN-SN-DEL-${++sequence}`,
    contractId,
    shippedDate,
    NOW,
    NOW,
  );
  await insert(
    `INSERT INTO delivery_item
    (delivery_order_id,contract_item_id,inventory_item_id,quantity,cost_cents,created_at,updated_at)
    VALUES (?,?,?,1,0,?,?)`,
    deliveryId,
    itemId,
    inventoryId,
    NOW,
    NOW,
  );
  await insert(
    `INSERT INTO inventory_movement
    (movement_type,inventory_item_id,quantity,from_custody_status,to_custody_status,
     reference_type,reference_id,created_by_account_id,created_at)
    VALUES ('issue',?,1,'company','customer','delivery_order',?,?,?)`,
    inventoryId,
    deliveryId,
    ADMIN,
    NOW,
  );
  await env.DB.prepare(
    `UPDATE inventory_item SET custody_status='customer', ownership='customer' WHERE id=?`,
  )
    .bind(inventoryId)
    .run();
  return deliveryId;
}

async function purchase(productId: number, unitPrice = 10000, freight = 10000) {
  const orderId = await insert(
    `INSERT INTO purchase_order
    (order_no,supplier_id,currency,fx_rate,status,total_amount_cents,other_cost_cents,
     owner_account_id,created_at,updated_at)
    VALUES (?,?,'CNY',100000000,'ordered',?,?,?, ?,?)`,
    `MARGIN-PO-${++sequence}`,
    ADMIN,
    unitPrice * 10,
    freight,
    ADMIN,
    NOW,
    NOW,
  );
  const purchaseItemId = await insert(
    `INSERT INTO purchase_order_item
    (purchase_order_id,product_id,ordered_quantity,unit_price_cents,total_price_cents,currency,fx_rate,created_at,updated_at)
    VALUES (?,?,10,?,?,'CNY',100000000,?,?)`,
    orderId,
    productId,
    unitPrice,
    unitPrice * 10,
    NOW,
    NOW,
  );
  const receiptId = await insert(
    `INSERT INTO goods_receipt
    (receipt_no,purchase_order_id,receipt_date,status,received_by_account_id,created_at,updated_at)
    VALUES (?,?,'2026-09-01','confirmed',?,?,?)`,
    `MARGIN-GR-${++sequence}`,
    orderId,
    ADMIN,
    NOW,
    NOW,
  );
  const receiptItemId = await insert(
    `INSERT INTO goods_receipt_item
    (goods_receipt_id,purchase_order_item_id,quantity,quality_status,inventory_mode,created_at,updated_at)
    VALUES (?,?,10,'qualified','batch',?,?)`,
    receiptId,
    purchaseItemId,
    NOW,
    NOW,
  );
  return { orderId, purchaseItemId, receiptId, receiptItemId };
}

async function api(contractId: number, token: string) {
  const ctx = createExecutionContext();
  const result = await worker.fetch(
    new Request(`https://preview.crm.reading.trade/api/v1/contracts/${contractId}/margin`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` },
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return result;
}

async function monthlyApi(path: string, values?: MonthlyExpenseInput, accountId = ADMIN) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://preview.crm.reading.trade/api/v1/monthly-profit${path}`, {
      method: values ? 'PUT' : 'GET',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=margin-token-${accountId}`,
        Origin: env.APP_ORIGIN ?? 'https://preview.crm.reading.trade',
        'Content-Type': 'application/json',
      },
      ...(values ? { body: JSON.stringify(values) } : {}),
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

function expenseValues(overrides: Partial<MonthlyExpenseInput> = {}): MonthlyExpenseInput {
  return {
    outboundFreightCents: 1000,
    laborCents: 2000,
    rentCents: 3000,
    otherCents: 0,
    status: 'confirmed',
    rowVersion: 0,
    remark: '测试月费用',
    ...overrides,
  };
}

describe('合同毛利：实际合同额、来源数量与完整性', () => {
  beforeAll(async () => {
    for (const [id, admin] of [
      [ADMIN, 1],
      [VIEWER, 0],
      [PROFIT_READER, 0],
    ]) {
      await env.DB.prepare(
        `INSERT INTO account
        (id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,
         display_name,is_admin,is_active,must_change_password,password_changed_at,row_version,created_at,updated_at)
        VALUES (?,?,?,'pbkdf2-sha256',1000,'s','h','毛利测试',?,1,0,?,1,?,?)`,
      )
        .bind(id, `margin-${id}`, `margin-${id}`, admin, NOW, NOW, NOW)
        .run();
      const hash = await sha256Hex(`margin-token-${id}`);
      await env.DB.prepare(
        `INSERT INTO session
        (account_id,token_hash,expires_at,absolute_expires_at,created_at,last_seen_at)
        VALUES (?,?,'2026-12-31T00:00:00.000Z','2026-12-31T00:00:00.000Z',?,?)`,
      )
        .bind(id, hash, NOW, NOW)
        .run();
    }
    await env.DB.prepare(
      `INSERT INTO supplier (id,name,normalized_name,created_at,updated_at)
      VALUES (?,'毛利测试供应商','毛利测试供应商',?,?)`,
    )
      .bind(ADMIN, NOW, NOW)
      .run();
    await env.DB.prepare(
      `INSERT INTO account_permission
      (account_id,module,can_view,can_view_actual_contract_amount,updated_at,updated_by_account_id)
      VALUES (?,'contract',1,1,?,?)`,
    )
      .bind(VIEWER, NOW, ADMIN)
      .run();
  });

  it('整单未发完时计入已发和剩余锁定商品，跨月发货及冲销不改变合同号归属月', async () => {
    const { contractId, itemId, productId } = await seedContract();
    const first = await batch(productId, 10000);
    const second = await batch(productId, 12000);
    await ship(contractId, itemId, '2026-09-20', [{ batchId: first, quantity: 2 }]);
    const allocation = await allocate(itemId, second, 1);
    const service = new ContractMarginService(env.DB);
    expect(await service.get(contractId)).toMatchObject({
      actualAmountCents: 60000,
      procurementCostCents: 32000,
      marginCents: 28000,
      status: 'estimated',
      fullyShipped: false,
      recognitionMonth: '2026-09',
    });
    await env.DB.prepare(`UPDATE supply_allocation SET status = 'consumed' WHERE id = ?`)
      .bind(allocation)
      .run();
    const last = await ship(contractId, itemId, '2026-10-02', [{ batchId: second, quantity: 1 }]);
    expect(await service.get(contractId)).toMatchObject({
      status: 'calculated',
      recognitionMonth: '2026-09',
      marginCents: 28000,
    });
    await env.DB.prepare(`UPDATE delivery_order SET status = 'reversed' WHERE id = ?`)
      .bind(last)
      .run();
    expect(await service.get(contractId)).toMatchObject({
      status: 'pending',
      fullyShipped: false,
      recognitionMonth: '2026-09',
      marginCents: null,
    });
  });

  it('跨批次旧发货行成本为零时仍按实际出库来源算 2×100+1×120', async () => {
    const { contractId, itemId, productId } = await seedContract();
    await ship(contractId, itemId, '2026-09-25', [
      { batchId: await batch(productId, 10000), quantity: 2 },
      { batchId: await batch(productId, 12000), quantity: 1 },
    ]);
    expect(await new ContractMarginService(env.DB).get(contractId)).toMatchObject({
      procurementCostCents: 32000,
      marginCents: 28000,
      marginRatePct: 46.67,
      status: 'calculated',
      problems: [],
    });
  });

  it('备货采购只计本合同数量及进货费用，改价后重新核算而不读取陈旧库存成本', async () => {
    const { contractId, itemId, productId } = await seedContract();
    const po = await purchase(productId);
    await allocate(itemId, await batch(productId, 1, 10, po.receiptItemId), 3);
    const service = new ContractMarginService(env.DB);
    expect(await service.get(contractId)).toMatchObject({
      procurementCostCents: 33000,
      marginCents: 27000,
    });
    await env.DB.prepare(
      `UPDATE purchase_order_item SET unit_price_cents=12000,total_price_cents=120000 WHERE id=?`,
    )
      .bind(po.purchaseItemId)
      .run();
    expect(await service.get(contractId)).toMatchObject({
      procurementCostCents: 39000,
      marginCents: 21000,
    });
    await env.DB.prepare(`UPDATE purchase_order SET other_cost_cents=20000 WHERE id=?`)
      .bind(po.orderId)
      .run();
    expect(await service.get(contractId)).toMatchObject({
      procurementCostCents: 42000,
      marginCents: 18000,
    });
  });

  it('缺采购、零成本及无库存来源发货均不显示完整毛利', async () => {
    const { contractId, itemId, productId } = await seedContract();
    const service = new ContractMarginService(env.DB);
    await allocate(itemId, await batch(productId, 10000), 1);
    expect(await service.get(contractId)).toMatchObject({
      knownCostCents: 10000,
      procurementCostCents: null,
      marginCents: null,
    });
    await allocate(itemId, await batch(productId, 0), 1);
    await ship(contractId, itemId, '2026-09-25', [], 1);
    const result = await service.get(contractId);
    expect(result.status).toBe('pending');
    expect(result.problems.some((problem) => problem.includes('出库来源'))).toBe(true);
    expect(result.problems.some((problem) => problem.includes('进货成本'))).toBe(true);
  });

  it('旧库存分配对应的实物已发出时只计一次成本，并定位到具体明细', async () => {
    const { contractId, itemId, productId } = await seedContract(1, 60000);
    await env.DB.prepare(
      `UPDATE product SET inventory_mode='serial',creates_customer_asset=1 WHERE id=?`,
    )
      .bind(productId)
      .run();
    const po = await purchase(productId);
    const inventoryId = await serialItem(productId, po.receiptItemId, 'company');
    await allocateItem(itemId, inventoryId, 1);
    await shipSerial(contractId, itemId, inventoryId, '2026-09-20');
    const result = await new ContractMarginService(env.DB).get(contractId);
    expect(result.knownCostCents).toBe(11000);
    expect(result.marginCents).toBeNull();
    expect(result.status).toBe('pending');
    expect(
      result.problems.some(
        (problem) => problem.includes('第 1 行') && problem.includes('已不在公司保管'),
      ),
    ).toBe(true);
    expect(result.problems.some((problem) => problem.includes('出库来源'))).toBe(false);
  });

  it('库存分配超过未发需求时只按未发数量计成本，并给出核对提示', async () => {
    const { contractId, itemId, productId } = await seedContract(3, 60000);
    await ship(contractId, itemId, '2026-09-20', [
      { batchId: await batch(productId, 10000), quantity: 2 },
    ]);
    await allocate(itemId, await batch(productId, 12000), 3);
    const result = await new ContractMarginService(env.DB).get(contractId);
    expect(result.knownCostCents).toBe(32000);
    expect(result.marginCents).toBeNull();
    expect(
      result.problems.some(
        (problem) =>
          problem.includes('第 1 行') &&
          problem.includes('未发需求 1 件') &&
          problem.includes('3 件有效库存分配'),
      ),
    ).toBe(true);
  });

  it('非库存服务明细不要求出库来源，按无直接成本参与毛利', async () => {
    const { contractId, itemId, productId } = await seedContract(1, 60000);
    const serviceKey = `MARGIN-SVC-${sequence}`;
    const serviceProductId = await insert(
      `INSERT INTO product
      (brand,brand_normalized,model,model_normalized,name,category,inventory_mode,
       creates_customer_asset,is_active,row_version,created_at,updated_at)
      VALUES ('瑞顶','瑞顶',?,?,'上门培训服务','service','none',0,1,1,?,?)`,
      serviceKey,
      serviceKey,
      NOW,
      NOW,
    );
    const serviceItemId = await insert(
      `INSERT INTO contract_item
      (contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,
       unit_price_cents,amount_cents,created_at,updated_at)
      VALUES (?,2,?,'瑞顶',?,'上门培训服务',1,0,0,?,?)`,
      contractId,
      serviceProductId,
      serviceKey,
      NOW,
      NOW,
    );
    await ship(contractId, itemId, '2026-09-25', [
      { batchId: await batch(productId, 10000), quantity: 1 },
    ]);
    await ship(contractId, serviceItemId, '2026-09-25', [], 1);
    expect(await new ContractMarginService(env.DB).get(contractId)).toMatchObject({
      procurementCostCents: 10000,
      marginCents: 50000,
      status: 'calculated',
      fullyShipped: true,
      problems: [],
    });
  });

  it('出库多于发货数量与缺少出库来源给出不同提示', async () => {
    const { contractId, itemId, productId } = await seedContract(2, 60000);
    await ship(
      contractId,
      itemId,
      '2026-09-25',
      [{ batchId: await batch(productId, 10000), quantity: 2 }],
      1,
    );
    const result = await new ContractMarginService(env.DB).get(contractId);
    expect(
      result.problems.some(
        (problem) => problem.includes('出库 2 件') && problem.includes('多于已发 1 件'),
      ),
    ).toBe(true);
    expect(result.problems.some((problem) => problem.includes('缺少对应的出库来源'))).toBe(false);
  });

  it('一个库存批次混入不同采购来源时要求核对，不取首笔采购价', async () => {
    const { contractId, itemId, productId } = await seedContract();
    const first = await purchase(productId);
    const second = await purchase(productId, 20000);
    const batchId = await batch(productId, 10000, 20, first.receiptItemId);
    await allocate(itemId, batchId, 3);
    await insert(
      `INSERT INTO inventory_movement
      (movement_type,inventory_batch_id,quantity,from_custody_status,to_custody_status,
       reference_type,reference_id,created_by_account_id,created_at)
      VALUES ('receipt',?,10,'supplier','company','goods_receipt',?,?,?)`,
      batchId,
      second.receiptId,
      ADMIN,
      NOW,
    );
    expect(await new ContractMarginService(env.DB).get(contractId)).toMatchObject({
      status: 'pending',
      marginCents: null,
      problems: ['库存批次混入不同采购来源，需先核对批次成本'],
    });
  });

  it('同单同批次多条相同产品明细不会任取首行造成数量错配，产品成本与合同合计守恒', async () => {
    const { contractId, itemId, productId } = await seedContract(1, 40000);
    const secondItem = await insert(
      `INSERT INTO contract_item
      (contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at)
      VALUES (?,2,?,'TEST','同品第二行','测试',1,20000,20000,?,?)`,
      contractId,
      productId,
      NOW,
      NOW,
    );
    const batchId = await batch(productId, 10000);
    const deliveryId = await ship(contractId, itemId, '2026-09-25', [{ batchId, quantity: 1 }]);
    await insert(
      `INSERT INTO delivery_item
      (delivery_order_id,contract_item_id,inventory_batch_id,quantity,cost_cents,created_at,updated_at)
      VALUES (?,?,?,1,0,?,?)`,
      deliveryId,
      secondItem,
      batchId,
      NOW,
      NOW,
    );
    await insert(
      `INSERT INTO inventory_movement
      (movement_type,inventory_batch_id,quantity,from_custody_status,to_custody_status,reference_type,reference_id,created_by_account_id,created_at)
      VALUES ('issue',?,1,'company','customer','delivery_order',?,?,?)`,
      batchId,
      deliveryId,
      ADMIN,
      NOW,
    );
    const result = await new ContractMarginService(env.DB).getBreakdown(contractId);
    expect(result.margin).toMatchObject({
      status: 'calculated',
      procurementCostCents: 20000,
      marginCents: 20000,
      problems: [],
    });
    expect(result.productCosts.get(productId)).toBe(20000);
  });

  it('同收货单的同产品不同采购行分别入库时，不误判本批次混入另一行来源', async () => {
    const { contractId, itemId, productId } = await seedContract();
    const first = await purchase(productId);
    const second = await purchase(productId, 20000);
    await env.DB.prepare('UPDATE goods_receipt_item SET goods_receipt_id=? WHERE id=?')
      .bind(first.receiptId, second.receiptItemId)
      .run();
    const batchId = await batch(productId, 10000, 10, first.receiptItemId);
    await allocate(itemId, batchId, 3);
    await insert(
      `INSERT INTO inventory_movement
      (movement_type,inventory_batch_id,quantity,from_custody_status,to_custody_status,reference_type,reference_id,created_by_account_id,created_at)
      VALUES ('receipt',?,10,'supplier','company','goods_receipt',?,?,?)`,
      batchId,
      first.receiptId,
      ADMIN,
      NOW,
    );
    expect(await new ContractMarginService(env.DB).get(contractId)).toMatchObject({
      status: 'estimated',
      procurementCostCents: 33000,
      problems: [],
    });
  });

  it('零实际合同额可显示亏损但不除零，取消合同不计毛利', async () => {
    const { contractId, itemId, productId } = await seedContract(1, 0);
    await allocate(itemId, await batch(productId, 10000), 1);
    expect(await new ContractMarginService(env.DB).get(contractId)).toMatchObject({
      marginCents: -10000,
      marginRatePct: null,
    });
    await env.DB.prepare(
      `UPDATE contract SET status='cancelled',cancelled_reason='测试取消' WHERE id=?`,
    )
      .bind(contractId)
      .run();
    expect(await new ContractMarginService(env.DB).get(contractId)).toMatchObject({
      status: 'cancelled',
      marginCents: null,
    });
  });

  it('API 必须同时具有合同、实际合同额和采购查看权限', async () => {
    const { contractId } = await seedContract();
    expect((await api(contractId, `margin-token-${ADMIN}`)).status).toBe(200);
    expect((await api(contractId, `margin-token-${VIEWER}`)).status).toBe(403);
    await env.DB.prepare(
      `INSERT INTO account_permission
      (account_id,module,can_view,updated_at,updated_by_account_id) VALUES (?,'procurement',1,?,?)`,
    )
      .bind(VIEWER, NOW, ADMIN)
      .run();
    expect((await api(contractId, `margin-token-${VIEWER}`)).status).toBe(200);
    await env.DB.prepare(
      `UPDATE account_permission SET can_view_actual_contract_amount=0 WHERE account_id=? AND module='contract'`,
    )
      .bind(VIEWER)
      .run();
    expect((await api(contractId, `margin-token-${VIEWER}`)).status).toBe(403);
    expect((await api(contractId, 'invalid-session')).status).toBe(401);
  });

  it('序列号商品按原采购核算价及汇率计费，保留进货费用', async () => {
    const { contractId, itemId, productId } = await seedContract(1, 100000);
    await env.DB.prepare(
      `UPDATE product SET inventory_mode='serial',creates_customer_asset=1 WHERE id=?`,
    )
      .bind(productId)
      .run();
    const po = await purchase(productId, 10000, 10000);
    await env.DB.prepare(`UPDATE purchase_order SET currency='USD',fx_rate=700000000 WHERE id=?`)
      .bind(po.orderId)
      .run();
    await env.DB.prepare(
      `UPDATE purchase_order_item SET currency='USD',fx_rate=700000000 WHERE id=?`,
    )
      .bind(po.purchaseItemId)
      .run();
    const inventoryId = await insert(
      `INSERT INTO inventory_item
      (brand,model,serial_no,normalized_serial_no,product_id,inbound_date,inbound_cost_cents,receipt_item_id,created_at,updated_at)
      VALUES ('TEST','serial',?,?,?,'2026-09-01',0,?,?,?)`,
      `margin-sn-${sequence}`,
      `margin-sn-${sequence}`,
      productId,
      po.receiptItemId,
      NOW,
      NOW,
    );
    await insert(
      `INSERT INTO supply_allocation
      (contract_item_id,allocation_source_type,inventory_item_id,allocated_quantity,status,created_at,updated_at)
      VALUES (?,'on_hand_item',?,1,'active',?,?)`,
      itemId,
      inventoryId,
      NOW,
      NOW,
    );
    expect(await new ContractMarginService(env.DB).get(contractId)).toMatchObject({
      procurementCostCents: 71000,
      marginCents: 29000,
    });
  });

  it('月报按合同号年月计一次，未发货与部分发货均纳入，确认费用后扣月费用', async () => {
    const { contractId, itemId, productId } = await seedContract(3, 60000, '2041-02');
    const stock = await batch(productId, 10000);
    const monthly = new MonthlyProfitService(env.DB);
    const allocation = await allocate(itemId, stock, 3);
    const unshipped = await monthly.get({ month: '2041-02', page: 1, pageSize: 20 });
    expect(unshipped.items[0]).toMatchObject({
      id: contractId,
      fullyShipped: false,
      status: 'estimated',
      recognitionMonth: '2041-02',
    });
    expect(unshipped.summary.marginCents).toBe(30000);
    await env.DB.prepare("UPDATE supply_allocation SET status='consumed' WHERE id=?")
      .bind(allocation)
      .run();
    await ship(contractId, itemId, '2041-01-10', [{ batchId: stock, quantity: 2 }]);
    const remaining = await allocate(itemId, stock, 1);
    expect((await monthly.get({ month: '2041-02', page: 1, pageSize: 20 })).summary).toEqual(
      unshipped.summary,
    );
    await env.DB.prepare("UPDATE supply_allocation SET status='consumed' WHERE id=?")
      .bind(remaining)
      .run();
    await ship(contractId, itemId, '2041-03-05', [{ batchId: stock, quantity: 1 }]);
    expect(
      (await monthly.get({ month: '2041-01', page: 1, pageSize: 20 })).summary.contractCount,
    ).toBe(0);
    expect(
      (await monthly.get({ month: '2041-03', page: 1, pageSize: 20 })).summary.contractCount,
    ).toBe(0);
    expect((await monthly.get({ month: '2041-02', page: 1, pageSize: 20 })).summary).toMatchObject({
      contractCount: 1,
      actualAmountCents: 60000,
      marginCents: 30000,
      expenseCents: null,
      profitCents: null,
    });
    const saved = await monthlyApi(
      '/2041-02/expenses',
      expenseValues({ status: 'draft', otherCents: null }),
    );
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect(
      (await monthly.get({ month: '2041-02', page: 1, pageSize: 20 })).summary.profitCents,
    ).toBeNull();
    expect((await monthlyApi('/2041-02/expenses', expenseValues({ rowVersion: 1 }))).status).toBe(
      200,
    );
    const response = await monthlyApi('?month=2041-02');
    expect(response.status).toBe(200);
    const data = ((await response.json()) as { data: MonthlyProfit }).data;
    expect(data.summary).toMatchObject({
      contractCount: 1,
      marginCents: 30000,
      expenseCents: 6000,
      profitCents: 24000,
    });
    expect(data.items[0]?.id).toBe(contractId);
    expect(
      data.summary.procurementCostCents! + data.summary.expenseCents! + data.summary.profitCents!,
    ).toBe(data.summary.actualAmountCents);
    expect(data.trend.map((point) => point.month)).toEqual([
      '2040-09',
      '2040-10',
      '2040-11',
      '2040-12',
      '2041-01',
      '2041-02',
    ]);
    expect(data.trend.at(-1)?.summary).toEqual(data.summary);
    expect(data.trend.at(-2)?.summary.contractCount).toBe(0);
    expect(data.trend.at(-2)?.summary.profitCents).toBeNull();
    const audit = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM audit_log
      WHERE entity_type='monthly_operating_expense' AND entity_id=204102`,
    ).first<{ count: number }>();
    expect(audit?.count).toBe(2);
  });

  it('无发货、无商品明细也列为待核对，草稿及取消合同排除；跨年趋势沿用编号月份', async () => {
    const pending = await seedContract(1, 20000, '2045-01');
    await env.DB.prepare('DELETE FROM contract_item WHERE id=?').bind(pending.itemId).run();
    const draft = await seedContract(1, 20000, '2045-01');
    await env.DB.prepare("UPDATE contract SET status='draft',sign_date=NULL WHERE id=?")
      .bind(draft.contractId)
      .run();
    const cancelled = await seedContract(1, 20000, '2045-01');
    await env.DB.prepare(
      "UPDATE contract SET status='cancelled',cancelled_reason='测试' WHERE id=?",
    )
      .bind(cancelled.contractId)
      .run();
    const previous = await seedContract(1, 20000, '2044-12');
    await allocate(previous.itemId, await batch(previous.productId, 10000), 1);
    const report = await new MonthlyProfitService(env.DB).get({
      month: '2045-01',
      page: 1,
      pageSize: 20,
    });
    expect(report.items.map((row) => row.id)).toEqual([pending.contractId]);
    expect(report.summary).toMatchObject({
      contractCount: 1,
      actualAmountCents: 20000,
      pendingCostCount: 1,
      marginCents: null,
    });
    expect(report.trend.at(-2)).toMatchObject({
      month: '2044-12',
      summary: { contractCount: 1, marginCents: 10000 },
    });
  });

  it('月报列出成本缺失合同；分页不改变全月汇总', async () => {
    for (const cost of [10000, 0]) {
      const { contractId, itemId, productId } = await seedContract(1, 20000, '2041-03');
      await ship(contractId, itemId, '2041-03-01', [
        { batchId: await batch(productId, cost), quantity: 1 },
      ]);
    }
    const report = await new MonthlyProfitService(env.DB).get({
      month: '2041-03',
      page: 1,
      pageSize: 1,
    });
    expect(report.total).toBe(2);
    expect(report.items).toHaveLength(1);
    expect(report.summary).toMatchObject({
      contractCount: 2,
      pendingCostCount: 1,
      knownMarginCents: 10000,
      marginCents: null,
      profitCents: null,
    });
    const next = await new MonthlyProfitService(env.DB).get({
      month: '2041-03',
      page: 2,
      pageSize: 1,
    });
    expect(next.summary).toEqual(report.summary);
    expect(next.trend).toEqual(report.trend);
    expect(report.summary.procurementCostCents).toBeNull();
    expect(next.items[0]?.id).not.toBe(report.items[0]?.id);
  });

  it('搜索覆盖分页外的合同及买方名称，但不改变全月汇总和趋势', async () => {
    const rows = [];
    for (let index = 0; index < 3; index += 1) {
      const row = await seedContract(1, 20000, '2042-06');
      await ship(row.contractId, row.itemId, '2042-06-10', [
        { batchId: await batch(row.productId, 10000), quantity: 1 },
      ]);
      rows.push(row);
    }
    const firstId = rows[0]!.contractId;
    const orgId = await insert(
      `INSERT INTO organization_unit
      (name,normalized_name,type,row_version,created_at,updated_at) VALUES ('趋势测试研究所','趋势测试研究所','research_institute',1,?,?)`,
      NOW,
      NOW,
    );
    await insert(
      `INSERT INTO contract_party
      (contract_id,organization_unit_id,role,name_snapshot,created_at,updated_at)
      VALUES (?,?,'buyer','趋势测试研究所',?,?)`,
      firstId,
      orgId,
      NOW,
      NOW,
    );
    const monthly = new MonthlyProfitService(env.DB);
    const all = await monthly.get({ month: '2042-06', page: 1, pageSize: 1 });
    expect(all.items[0]?.id).not.toBe(firstId);
    const result = await monthly.get({
      month: '2042-06',
      page: 1,
      pageSize: 1,
      q: '  趋势测试研究所 ',
    });
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({ id: firstId, buyerName: '趋势测试研究所' });
    expect(result.summary).toEqual(all.summary);
    expect(result.trend).toEqual(all.trend);
    for (const q of [result.items[0]!.contractNo.toLowerCase(), '毛利测试合同']) {
      expect((await monthly.get({ month: '2042-06', page: 1, pageSize: 20, q })).total).toBe(
        q === '毛利测试合同' ? 3 : 1,
      );
    }
    const response = await monthlyApi('?month=2042-06&q=' + encodeURIComponent('趋势测试研究所'));
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: MonthlyProfit }).data.items[0]?.id).toBe(firstId);
    expect((await monthlyApi('?month=2042-06&q=' + 'a'.repeat(201))).status).toBe(422);
  });

  it('费用校验拒绝漏填确认、负数、非法月份及非管理员访问', async () => {
    for (const values of [expenseValues({ otherCents: null }), expenseValues({ rentCents: -1 })]) {
      const response = await monthlyApi('/2041-04/expenses', values);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
    }
    expect((await monthlyApi('?month=2041-13')).status).toBeGreaterThanOrEqual(400);
    expect((await monthlyApi('/2041-13/expenses', expenseValues())).status).toBeGreaterThanOrEqual(
      400,
    );
    expect((await monthlyApi('?month=2041-04', undefined, VIEWER)).status).toBe(403);
    expect((await monthlyApi('/2041-04/expenses', expenseValues(), VIEWER)).status).toBe(403);
    expect(
      await env.DB.prepare(
        `SELECT * FROM monthly_operating_expense WHERE expense_month='2041-04'`,
      ).first(),
    ).toBeNull();
  });

  it('费用并发保存仅一个成功，失败不新增审计；重复新增不覆盖已有月份', async () => {
    expect((await monthlyApi('/2041-05/expenses', expenseValues())).status).toBe(200);
    expect((await monthlyApi('/2041-05/expenses', expenseValues())).status).toBe(409);
    const responses = await Promise.all([
      monthlyApi('/2041-05/expenses', expenseValues({ rowVersion: 1, laborCents: 4000 })),
      monthlyApi('/2041-05/expenses', expenseValues({ rowVersion: 1, laborCents: 5000 })),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const row = await env.DB.prepare(
      `SELECT row_version FROM monthly_operating_expense WHERE expense_month='2041-05'`,
    ).first<{ row_version: number }>();
    expect(row?.row_version).toBe(2);
    const audit = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM audit_log
      WHERE entity_type='monthly_operating_expense' AND entity_id=204105`,
    ).first<{ count: number }>();
    expect(audit?.count).toBe(2);
    const summary = (
      await new MonthlyProfitService(env.DB).get({ month: '2041-05', page: 1, pageSize: 20 })
    ).summary;
    expect(summary.contractCount).toBe(0);
    expect(summary.profitCents).toBeLessThan(0);
  });

  it('月报独立权限可读完整报表，仅查看不能保存；编辑保留确认、审计和乐观锁', async () => {
    const { contractId, itemId, productId } = await seedContract(1, 60000, '2043-07');
    const batchId = await batch(productId, 10000);
    await ship(contractId, itemId, '2043-07-20', [{ batchId, quantity: 1 }]);
    await env.DB.prepare(
      `INSERT INTO account_permission
       (account_id,module,can_view,can_edit,updated_at,updated_by_account_id)
       VALUES (?,'monthly_profit',1,0,?,?)`,
    )
      .bind(PROFIT_READER, NOW, ADMIN)
      .run();
    const response = await monthlyApi('?month=2043-07', undefined, PROFIT_READER);
    expect(response.status).toBe(200);
    const result = (await response.json()) as { data: MonthlyProfit };
    expect(result.data.items.find((item) => item.id === contractId)).toMatchObject({
      actualAmountCents: 60000,
      procurementCostCents: 10000,
      marginCents: 50000,
    });
    expect((await api(contractId, `margin-token-${PROFIT_READER}`)).status).toBe(403);
    expect((await monthlyApi('/2043-07/expenses', expenseValues(), PROFIT_READER)).status).toBe(
      403,
    );
    expect(
      await env.DB.prepare(
        `SELECT * FROM monthly_operating_expense WHERE expense_month='2043-07'`,
      ).first(),
    ).toBeNull();

    await env.DB.prepare(
      `UPDATE account_permission SET can_edit=1 WHERE account_id=? AND module='monthly_profit'`,
    )
      .bind(PROFIT_READER)
      .run();
    expect(
      (await monthlyApi('/2043-07/expenses', expenseValues({ status: 'draft' }), PROFIT_READER))
        .status,
    ).toBe(200);
    expect(
      (await monthlyApi('/2043-07/expenses', expenseValues({ rowVersion: 1 }), PROFIT_READER))
        .status,
    ).toBe(200);
    expect(
      (await monthlyApi('/2043-07/expenses', expenseValues({ rowVersion: 1 }), PROFIT_READER))
        .status,
    ).toBe(409);
    const audit = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM audit_log WHERE entity_type='monthly_operating_expense' AND entity_id=204307 AND account_id=?`,
    )
      .bind(PROFIT_READER)
      .first<{ count: number }>();
    expect(audit?.count).toBe(2);
    const summary = await monthlyApi('?month=2043-07', undefined, PROFIT_READER);
    expect(((await summary.json()) as { data: MonthlyProfit }).data.summary.profitCents).toBe(
      44000,
    );
  });
  it('月报拆解和CSV遵守独立查看权限，导出全月且防公式注入', async () => {
    const first = await seedContract(1, 25000, '2044-02');
    await seedContract(1, 35000, '2044-02');
    await env.DB.prepare('UPDATE contract SET title=? WHERE id=?')
      .bind('=SUM(1,2),"测试"', first.contractId)
      .run();
    expect((await monthlyApi('/export?month=2044-02', undefined, VIEWER)).status).toBe(403);
    expect((await monthlyApi('/decomposition?month=2044-02', undefined, VIEWER)).status).toBe(403);
    expect((await monthlyApi('/decomposition?month=2044-02')).status).toBe(200);
    expect((await monthlyApi('/decomposition?month=bad')).status).toBe(422);
    const response = await monthlyApi('/export?month=2044-02&pageSize=1&q=does-not-match');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/csv');
    const csv = await response.text();
    expect(csv).toContain(`'=SUM(1,2),""测试""`);
    expect(csv).toContain('250');
    expect(csv).toContain('350');
    expect(csv).toContain('全月经营费用');
    expect(csv).toContain('不分摊到合同');
    expect(csv.split('\r\n')).toHaveLength(4);
  });
});
