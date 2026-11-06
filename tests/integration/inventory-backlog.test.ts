import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  inventoryBacklogResponseSchema,
  inventoryBacklogTargetsResponseSchema,
} from '@ruiding/shared';
import worker from '../../api/src/index';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';

const NOW = '2026-11-05T00:00:00.000Z';
const COST_TOKEN = 'fake-backlog-cost-view';
const REDACTED_TOKEN = 'fake-backlog-redacted-view';
const DENIED_TOKEN = 'fake-backlog-denied';
const BASE = 99500;

async function call(path: string, token?: string) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://preview.crm.reading.trade/api/v1/inventory/${path}`, {
      headers: token ? { Cookie: `${SESSION_COOKIE_NAME}=${token}` } : {},
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-06T00:00:00Z'));
  const accounts = [
    [BASE, COST_TOKEN],
    [BASE + 1, REDACTED_TOKEN],
    [BASE + 2, DENIED_TOKEN],
  ] as const;
  for (const [id, token] of accounts) {
    await env.DB.prepare(
      `
      INSERT INTO account (id, username, username_normalized, password_algorithm,
        password_iterations, password_salt, password_hash, display_name,
        password_changed_at, created_at, updated_at)
      VALUES (?, ?, ?, 'pbkdf2-sha256', 1000, 'fake-salt', 'fake-hash', '虚构积压测试员', ?, ?, ?)
    `,
    )
      .bind(id, token, token, NOW, NOW, NOW)
      .run();
    await env.DB.prepare(
      `
      INSERT INTO session (account_id, token_hash, expires_at, absolute_expires_at, created_at, last_seen_at)
      VALUES (?, ?, '2026-12-31T00:00:00.000Z', '2026-12-31T00:00:00.000Z', ?, ?)
    `,
    )
      .bind(id, await sha256Hex(token), NOW, NOW)
      .run();
  }
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO account_permission
      (account_id,module,can_view,can_edit,can_archive,updated_at,updated_by_account_id)
      VALUES (?, 'inventory', 1, 0, 0, ?, ?)`,
    ).bind(BASE, NOW, BASE),
    env.DB.prepare(
      `INSERT INTO account_permission
      (account_id,module,can_view,can_edit,can_archive,updated_at,updated_by_account_id)
      VALUES (?, 'procurement', 1, 0, 0, ?, ?)`,
    ).bind(BASE, NOW, BASE),
    env.DB.prepare(
      `INSERT INTO account_permission
      (account_id,module,can_view,can_edit,can_archive,updated_at,updated_by_account_id)
      VALUES (?, 'inventory', 1, 0, 0, ?, ?)`,
    ).bind(BASE + 1, NOW, BASE),
  ]);

  const products = [
    [BASE, 'FAKE-METER', 'OLD-ZL6', 'serial', '旧序列号库存'],
    [BASE + 1, 'FAKE-NEW', 'NEW-HIGH', 'batch', '高价新品'],
    [BASE + 2, 'FAKE-MIX', 'MIXED', 'serial', '可用与超期锁库并存'],
    [BASE + 3, 'FAKE-PENDING', 'PENDING', 'batch', '活合同待发'],
  ] as const;
  await env.DB.batch(
    products.map(([id, brand, model, mode, name]) =>
      env.DB.prepare(
        `
        INSERT INTO product (id,brand,brand_normalized,model,model_normalized,name,category,
          specification,inventory_mode,unit,created_at,updated_at)
        VALUES (?,?,?,?,?,?,'虚构测试','虚构规格',?,'台',?,?)
      `,
      ).bind(id, brand, brand, model, model, name, mode, NOW, NOW),
    ),
  );

  await env.DB.batch([
    env.DB.prepare(
      `
      INSERT INTO inventory_item
        (id,brand,model,serial_no,normalized_serial_no,product_id,ownership,custody_status,
         intended_use,quality_status,inbound_date,inbound_cost_cents,created_at,updated_at)
      VALUES (?, 'FAKE-METER','OLD-ZL6','OLD-1','OLD-1',?,'company','company','sale','qualified',
        '2024-01-01',6000000,?,?)
    `,
    ).bind(BASE, BASE, NOW, NOW),
    env.DB.prepare(
      `
      INSERT INTO inventory_batch
        (id,batch_no,product_id,on_hand_quantity,allocated_quantity,inbound_date,inbound_cost_cents,
         ownership,custody_status,intended_use,quality_status,created_at,updated_at)
      VALUES (?, 'NEW-BATCH',?,1,0,'2026-11-01',12000000,'company','company','sale','qualified',?,?)
    `,
    ).bind(BASE, BASE + 1, NOW, NOW),
    env.DB.prepare(
      `
      INSERT INTO inventory_item
        (id,brand,model,serial_no,normalized_serial_no,product_id,ownership,custody_status,
         intended_use,quality_status,inbound_date,inbound_cost_cents,created_at,updated_at)
      VALUES (?, 'FAKE-MIX','MIXED','MIX-FREE','MIX-FREE',?,'company','company','sale','qualified',
        '2024-06-01',4000000,?,?)
    `,
    ).bind(BASE + 1, BASE + 2, NOW, NOW),
    env.DB.prepare(
      `
      INSERT INTO inventory_item
        (id,brand,model,serial_no,normalized_serial_no,product_id,ownership,custody_status,
         intended_use,quality_status,inbound_date,inbound_cost_cents,created_at,updated_at)
      VALUES (?, 'FAKE-MIX','MIXED','MIX-LOCKED','MIX-LOCKED',?,'company','company','sale','qualified',
        '2024-06-01',3000000,?,?)
    `,
    ).bind(BASE + 2, BASE + 2, NOW, NOW),
    env.DB.prepare(
      `
      INSERT INTO inventory_batch
        (id,batch_no,product_id,on_hand_quantity,allocated_quantity,inbound_date,inbound_cost_cents,
         ownership,custody_status,intended_use,quality_status,created_at,updated_at)
      VALUES (?, 'PENDING-BATCH',?,2,0,'2024-03-01',2000000,'company','company','sale','qualified',?,?)
    `,
    ).bind(BASE + 1, BASE + 3, NOW, NOW),
  ]);

  await env.DB.batch([
    env.DB.prepare(
      `
      INSERT INTO contract
        (id,contract_no,title,status,sign_date,amount_cents,owner_account_id,created_by_account_id,created_at,updated_at)
      VALUES (?, 'RD269950000','虚构超期锁库合同','signed','2026-01-01',0,?,?,?,?)
    `,
    ).bind(BASE, BASE, BASE, NOW, NOW),
    env.DB.prepare(
      `
      INSERT INTO contract_item
        (id,contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,
         unit_price_cents,amount_cents,created_at,updated_at)
      VALUES (?,?,1,?,'FAKE-MIX','MIXED','虚构',1,0,0,?,?)
    `,
    ).bind(BASE, BASE, BASE + 2, NOW, NOW),
    env.DB.prepare(
      `
      INSERT INTO supply_allocation
        (id,contract_item_id,allocation_source_type,inventory_item_id,allocated_quantity,status,created_at,updated_at)
      VALUES (?,?, 'on_hand_item',?,1,'active','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')
    `,
    ).bind(BASE, BASE, BASE + 2),
    env.DB.prepare(
      `
      INSERT INTO contract
        (id,contract_no,title,status,sign_date,amount_cents,owner_account_id,created_by_account_id,created_at,updated_at)
      VALUES (?, 'RD269950001','虚构待发合同','performing','2026-10-01',0,?,?,?,?)
    `,
    ).bind(BASE + 1, BASE, BASE, NOW, NOW),
    env.DB.prepare(
      `
      INSERT INTO contract_item
        (id,contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,
         unit_price_cents,amount_cents,created_at,updated_at)
      VALUES (?,?,1,?,'FAKE-PENDING','PENDING','虚构',2,0,0,?,?)
    `,
    ).bind(BASE + 1, BASE + 1, BASE + 3, NOW, NOW),
  ]);
});

afterAll(() => vi.useRealTimers());

const EXTRA = {
  mixed: BASE + 10,
  covered: BASE + 11,
  mismatch: BASE + 12,
  zeroCost: BASE + 13,
  staleLine: BASE + 14,
  overdue: BASE + 15,
  window: BASE + 16,
  future: BASE + 17,
  partial: BASE + 18,
  shortage: BASE + 19,
  partialShipped: BASE + 20,
};
let nextId = BASE + 100;
let uncoveredLineId = 0;
let coveredLineId = 0;
let coveredBatchId = 0;

async function batch(
  productId: number,
  onHand: number,
  allocated: number,
  cost: number,
  date = '2025-01-01',
) {
  const id = nextId++;
  await env.DB.prepare(
    `INSERT INTO inventory_batch(id,batch_no,product_id,on_hand_quantity,allocated_quantity,
    inbound_date,inbound_cost_cents,ownership,custody_status,intended_use,quality_status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,'company','company','sale','qualified',?,?)`,
  )
    .bind(id, `FAKE-BATCH-${id}`, productId, onHand, allocated, date, cost, NOW, NOW)
    .run();
  return id;
}
async function line(productId: number, quantity: number, date: string | null = null) {
  const id = nextId++;
  await env.DB.prepare(
    `INSERT INTO contract_item(id,contract_id,seq_no,product_id,brand_snapshot,model_snapshot,
    description,quantity,unit_price_cents,amount_cents,required_delivery_date,created_at,updated_at)
    VALUES(?,?,?,?,'FAKE','AUDIT','FAKE',?,0,0,?,?,?)`,
  )
    .bind(id, BASE, id, productId, quantity, date, NOW, NOW)
    .run();
  return id;
}
async function lock(
  itemId: number,
  batchId: number,
  quantity: number,
  at = '2026-01-01T00:00:00Z',
) {
  await env.DB.prepare(
    `INSERT INTO supply_allocation(contract_item_id,allocation_source_type,inventory_batch_id,
    allocated_quantity,status,created_at,updated_at) VALUES(?,'on_hand_batch',?,?,'active',?,?)`,
  )
    .bind(itemId, batchId, quantity, at, at)
    .run();
}
async function shipment(itemId: number, quantity: number, date: string) {
  const id = nextId++;
  await env.DB.prepare(
    `INSERT INTO delivery_order(id,delivery_no,contract_id,status,shipped_date,created_at,updated_at)
    VALUES(?,?,?,'shipped',?,?,?)`,
  )
    .bind(id, `FAKE-DLV-${id}`, BASE, date, NOW, NOW)
    .run();
  await env.DB.prepare(
    `INSERT INTO delivery_item(delivery_order_id,contract_item_id,quantity,created_at,updated_at)
    VALUES(?,?,?,?,?)`,
  )
    .bind(id, itemId, quantity, NOW, NOW)
    .run();
}
async function backlog(months = 6, token = COST_TOKEN) {
  const response = await call(`backlog?salesWindowMonths=${months}`, token);
  expect(response.status).toBe(200);
  return inventoryBacklogResponseSchema.parse(((await response.json()) as { data: unknown }).data);
}

beforeAll(async () => {
  for (const id of Object.values(EXTRA)) {
    await env.DB.prepare(
      `INSERT INTO product(id,brand,brand_normalized,model,model_normalized,name,category,
      inventory_mode,unit,created_at,updated_at) VALUES(?,'FAKE','fake',?,?,?,'FAKE','batch','台',?,?)`,
    )
      .bind(id, `AUDIT-${id}`, `audit-${id}`, `虚构审查${id}`, NOW, NOW)
      .run();
  }
  await env.DB.prepare(
    `INSERT INTO account_permission(account_id,module,can_view,can_edit,can_archive,updated_at,updated_by_account_id)
    VALUES(?,'contract',1,1,0,?,?)`,
  )
    .bind(BASE, NOW, BASE)
    .run();
  await batch(EXTRA.mixed, 1, 0, 200_000);
  await batch(EXTRA.mixed, 99, 0, 200_000, '2026-10-22');
  coveredBatchId = await batch(EXTRA.covered, 5, 3, 3_000_000);
  coveredLineId = await line(EXTRA.covered, 3, '2027-03-01');
  await lock(coveredLineId, coveredBatchId, 3);
  const mismatch = await batch(EXTRA.mismatch, 5, 3, 100_000);
  await lock(await line(EXTRA.mismatch, 1), mismatch, 1);
  const zero = await batch(EXTRA.zeroCost, 1, 1, 0);
  await lock(await line(EXTRA.zeroCost, 1), zero, 1);
  const stale = await batch(EXTRA.staleLine, 5, 3, 100_000);
  const staleLine = await line(EXTRA.staleLine, 3);
  await lock(staleLine, stale, 3);
  await shipment(staleLine, 3, '2026-01-01');
  uncoveredLineId = await line(EXTRA.staleLine, 3);
  const overdue = await batch(EXTRA.overdue, 2, 1, 100_000);
  await lock(await line(EXTRA.overdue, 2, '2026-11-01'), overdue, 1, NOW);
  await batch(EXTRA.window, 1, 0, 6_000_000);
  await shipment(await line(EXTRA.window, 1), 1, '2026-02-01');
  await batch(EXTRA.future, 1, 0, 6_000_000, '2027-01-01');
  const partial = await batch(EXTRA.partial, 5, 1, 1_000_000);
  await lock(await line(EXTRA.partial, 3), partial, 1);
  await batch(EXTRA.shortage, 2, 0, 1_000_000);
  await line(EXTRA.shortage, 5);
  const partialShipped = await batch(EXTRA.partialShipped, 3, 3, 1_000_000);
  const partialLine = await line(EXTRA.partialShipped, 5);
  await lock(partialLine, partialShipped, 3);
  await shipment(partialLine, 2, '2026-10-01');
});

describe('库存积压事实接口与获客种子', () => {
  it('聚合可用、成本、库龄、活合同待发和超期锁库，并保留两类事实并存', async () => {
    const response = await call('backlog?salesWindowMonths=6&overdueAllocationDays=60', COST_TOKEN);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const body = (await response.json()) as { data: unknown };
    const data = inventoryBacklogResponseSchema.parse(body.data);

    const old = data.items.find((item) => item.productId === BASE)!;
    expect(old.availableQuantity).toBe(1);
    expect(old.knownAvailableValueCents).toBe(6_000_000);
    expect(old.longestAgingDays).toBeGreaterThan(365);
    expect(old.details[0]?.agingDays).toBe(old.longestAgingDays);

    const mixed = data.items.find((item) => item.productId === BASE + 2)!;
    expect(mixed.availableQuantity).toBe(1);
    expect(mixed.allocatedQuantity).toBe(1);
    expect(mixed.longLockedQuantity).toBe(1);
    expect(mixed.longLockedContractCount).toBe(1);
    expect(mixed.knownLongLockedValueCents).toBe(3_000_000);
    expect(
      mixed.details.find((detail) => detail.referenceNo === 'MIX-LOCKED')?.allocations[0]
        ?.longLocked,
    ).toBe(true);

    const pending = data.items.find((item) => item.productId === BASE + 3)!;
    expect(pending.recentShippedQuantity).toBe(0);
    expect(pending.activeContractPendingQuantity).toBe(2);
  });

  it('无采购权限时服务端把所有金额置空，详情也不泄漏单件成本', async () => {
    const response = await call('backlog', REDACTED_TOKEN);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: unknown };
    const data = inventoryBacklogResponseSchema.parse(body.data);
    expect(data.summary.totalKnownAvailableValueCents).toBeNull();
    expect(data.items.every((item) => item.knownAvailableValueCents === null)).toBe(true);
    expect(data.items.every((item) => item.knownLongLockedValueCents === null)).toBe(true);
    expect(
      data.items.flatMap((item) => item.details).every((detail) => detail.unitCostCents === null),
    ).toBe(true);
  });

  it('搜索种子使用统一基线，且强制同时具备库存与采购查看权限', async () => {
    const allowed = await call('backlog/targets', COST_TOKEN);
    expect(allowed.status).toBe(200);
    const body = (await allowed.json()) as { data: unknown };
    const data = inventoryBacklogTargetsResponseSchema.parse(body.data);
    expect(data.items.map((item) => item.productId)).toContain(BASE);
    expect(data.items.find((item) => item.productId === BASE)?.recommendedKeyword).toContain(
      'OLD-ZL6',
    );
    expect(data.items.map((item) => item.productId)).not.toContain(BASE + 3);
    expect((await call('backlog/targets', REDACTED_TOKEN)).status).toBe(403);
  });

  it('拒绝未登录、无库存权限和越界查询参数', async () => {
    expect((await call('backlog')).status).toBe(401);
    expect((await call('backlog', DENIED_TOKEN)).status).toBe(403);
    expect((await call('backlog?salesWindowMonths=0', COST_TOKEN)).status).toBe(422);
    expect((await call('backlog?overdueAllocationDays=366', COST_TOKEN)).status).toBe(422);
  });

  it('混龄只以超龄货值判断系统入选，已锁需求不排除自由库存', async () => {
    const data = await backlog();
    const mixed = data.items.find((item) => item.productId === EXTRA.mixed)!;
    expect(mixed.knownAvailableValueCents).toBe(20_000_000);
    expect(data.systemTargets!.productIds).not.toContain(EXTRA.mixed);
    const covered = data.items.find((item) => item.productId === EXTRA.covered)!;
    expect(covered).toMatchObject({
      availableQuantity: 2,
      allocatedQuantity: 3,
      activeContractPendingQuantity: 3,
      effectiveAllocatedQuantity: 3,
      unallocatedDemandQuantity: 0,
      unsupportedAvailableQuantity: 2,
      issues: [],
    });
    expect(data.systemTargets!.productIds).toContain(EXTRA.covered);
    expect(covered.longLockedQuantity).toBe(3);
    expect(covered.overduePendingQuantity).toBe(0);
    expect(covered.futureDeliveryQuantity).toBe(3);
  });

  it('异常占用不跨明细冲抵，不吞掉账面与分配差异', async () => {
    const data = await backlog();
    const stale = data.items.find((item) => item.productId === EXTRA.staleLine)!;
    expect(stale.unallocatedDemandQuantity).toBeNull();
    expect(
      stale.demands.find((d) => d.contractItemId === uncoveredLineId)?.unallocatedQuantity,
    ).toBe(3);
    const mismatch = data.items.find((item) => item.productId === EXTRA.mismatch)!;
    expect(mismatch).toMatchObject({
      availableQuantity: 2,
      allocatedQuantity: 3,
      unallocatedDemandQuantity: null,
    });
    expect(mismatch.issues.join(' ')).toContain('账面占用');
    expect(data.systemTargets!.productIds).not.toContain(EXTRA.mismatch);
    expect(data.items.find((item) => item.productId === EXTRA.future)?.issues.join(' ')).toContain(
      '入库日期',
    );
  });

  it('锁库成本独立披露、全局合同去重，短锁合同仍可逾期', async () => {
    const data = await backlog();
    const zero = data.items.find((item) => item.productId === EXTRA.zeroCost)!;
    expect(zero).toMatchObject({
      unknownCostQuantity: 0,
      costComplete: true,
      unknownLongLockedCostQuantity: 1,
      longLockedCostComplete: false,
      knownLongLockedValueCents: 0,
    });
    expect(data.summary.longLockedContractCount).toBe(1);
    expect(data.items.find((item) => item.productId === EXTRA.overdue)).toMatchObject({
      longLockedQuantity: 0,
      overduePendingQuantity: 2,
      missingDeliveryDateQuantity: 0,
    });
    expect(
      data.items.find((item) => item.productId === EXTRA.partial)?.missingDeliveryDateQuantity,
    ).toBe(3);
  });

  it('部分占供、库存不足和部分发货分别计算剩余需求', async () => {
    const data = await backlog();
    expect(data.items.find((item) => item.productId === EXTRA.partial)).toMatchObject({
      availableQuantity: 4,
      unallocatedDemandQuantity: 2,
      potentialCoveredQuantity: 2,
      unsupportedAvailableQuantity: 2,
    });
    expect(data.items.find((item) => item.productId === EXTRA.shortage)).toMatchObject({
      availableQuantity: 2,
      unallocatedDemandQuantity: 5,
      potentialCoveredQuantity: 2,
      unsupportedAvailableQuantity: 0,
    });
    expect(data.items.find((item) => item.productId === EXTRA.partialShipped)).toMatchObject({
      availableQuantity: 0,
      allocatedQuantity: 3,
      activeContractPendingQuantity: 3,
      unallocatedDemandQuantity: 0,
    });
  });

  it('个人观察窗口不改变系统6月基线，无成本响应不带种子或货值排序', async () => {
    const data = await backlog(12);
    expect(data.items.find((item) => item.productId === EXTRA.window)?.recentShippedQuantity).toBe(
      1,
    );
    expect(data.systemTargets!.productIds).toContain(EXTRA.window);
    const response = await call('backlog/targets', COST_TOKEN);
    const targets = inventoryBacklogTargetsResponseSchema.parse(
      ((await response.json()) as { data: unknown }).data,
    );
    expect(targets.items.map((item) => item.productId)).toEqual(data.systemTargets!.productIds);
    const redacted = await backlog(6, REDACTED_TOKEN);
    expect(redacted.systemTargets).toBeNull();
    expect(redacted.items.map((item) => item.productId)).toEqual(
      redacted.items.map((item) => item.productId).sort((a, b) => a - b),
    );
  });

  it('只读分析不改变库存、分配、发货和流水', async () => {
    const snapshot = async () =>
      JSON.stringify(
        await env.DB.batch([
          env.DB.prepare('SELECT * FROM inventory_item ORDER BY id'),
          env.DB.prepare('SELECT * FROM inventory_batch ORDER BY id'),
          env.DB.prepare('SELECT * FROM supply_allocation ORDER BY id'),
          env.DB.prepare('SELECT * FROM delivery_item ORDER BY id'),
          env.DB.prepare('SELECT * FROM inventory_movement ORDER BY id'),
        ]).then((results) => results.map((result) => result.results)),
      );
    const before = await snapshot();
    await backlog();
    await call('backlog/targets', COST_TOKEN);
    expect(await snapshot()).toBe(before);
  });

  it('合同交期单独保存、审计和版本保护，不改变数量金额与锁库', async () => {
    async function update(itemId: number, body: Record<string, unknown>, token = COST_TOKEN) {
      const ctx = createExecutionContext();
      const response = await worker.fetch(
        new Request(
          `https://preview.crm.reading.trade/api/v1/contracts/${BASE}/items/${itemId}/delivery-date`,
          {
            method: 'PUT',
            headers: {
              Cookie: `${SESSION_COOKIE_NAME}=${token}`,
              'Content-Type': 'application/json',
              Origin: env.APP_ORIGIN,
            },
            body: JSON.stringify(body),
          },
        ),
        env,
        ctx,
      );
      await waitOnExecutionContext(ctx);
      return response;
    }
    const version = async () =>
      (await env.DB.prepare('SELECT row_version FROM contract WHERE id=?')
        .bind(BASE)
        .first<{ row_version: number }>())!.row_version;
    const snapshot = async () => ({
      item: await env.DB.prepare(
        'SELECT quantity,unit_price_cents,amount_cents FROM contract_item WHERE id=?',
      )
        .bind(coveredLineId)
        .first(),
      batch: await env.DB.prepare('SELECT * FROM inventory_batch WHERE id=?')
        .bind(coveredBatchId)
        .first(),
    });
    const before = await snapshot();
    const rowVersion = await version();
    expect(
      (
        await update(coveredLineId, {
          requiredDeliveryDate: '2026-11-01',
          reason: '双方确认的交期',
          rowVersion,
        })
      ).status,
    ).toBe(200);
    expect(await version()).toBe(rowVersion + 1);
    expect(await snapshot()).toEqual(before);
    expect(
      (await backlog()).items.find((item) => item.productId === EXTRA.covered)
        ?.overduePendingQuantity,
    ).toBe(3);
    const audit = await env.DB.prepare(
      "SELECT reason FROM audit_log WHERE action='contract.delivery_date.update' AND entity_id=? ORDER BY id DESC LIMIT 1",
    )
      .bind(BASE)
      .first<{ reason: string }>();
    expect(audit?.reason).toBe('双方确认的交期');
    const child = await env.DB.prepare(
      "SELECT after_json FROM audit_log WHERE entity_type='contract_item' AND entity_id=? ORDER BY id DESC LIMIT 1",
    )
      .bind(coveredLineId)
      .first<{ after_json: string }>();
    expect(JSON.parse(child!.after_json).requiredDeliveryDate).toBe('2026-11-01');
    expect(
      (
        await update(coveredLineId, {
          requiredDeliveryDate: '2027-03-01',
          reason: '旧版本',
          rowVersion,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await update(BASE + 1, {
          requiredDeliveryDate: '2027-03-01',
          reason: '串合同',
          rowVersion: await version(),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await update(coveredLineId, {
          requiredDeliveryDate: '2026-02-30',
          reason: '无效日期',
          rowVersion: await version(),
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await update(coveredLineId, {
          requiredDeliveryDate: null,
          reason: '',
          rowVersion: await version(),
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await update(coveredLineId, {
          requiredDeliveryDate: null,
          reason: '不能夹带商品变更',
          quantity: 99,
          rowVersion: await version(),
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await update(
          coveredLineId,
          { requiredDeliveryDate: null, reason: '无编辑权', rowVersion: await version() },
          REDACTED_TOKEN,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await update(coveredLineId, {
          requiredDeliveryDate: null,
          reason: '交期尚未确认',
          rowVersion: await version(),
        })
      ).status,
    ).toBe(200);
    expect(
      (await backlog()).items.find((item) => item.productId === EXTRA.covered)
        ?.missingDeliveryDateQuantity,
    ).toBe(3);
    await env.DB.prepare("UPDATE contract SET status='completed' WHERE id=?").bind(BASE).run();
    expect(
      (
        await update(coveredLineId, {
          requiredDeliveryDate: '2027-03-01',
          reason: '终态禁止',
          rowVersion: await version(),
        })
      ).status,
    ).toBe(409);
    await env.DB.prepare("UPDATE contract SET status='signed' WHERE id=?").bind(BASE).run();
    expect(
      (
        await update(coveredLineId, {
          requiredDeliveryDate: '2027-03-01',
          reason: '恢复虚构交期',
          rowVersion: await version(),
        })
      ).status,
    ).toBe(200);
    expect(await snapshot()).toEqual(before);
  });
});
