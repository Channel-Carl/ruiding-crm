import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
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
    expect(mixed.overdueAllocatedQuantity).toBe(1);
    expect(mixed.overdueAllocatedContractCount).toBe(1);
    expect(mixed.knownOverdueAllocatedValueCents).toBe(3_000_000);
    expect(
      mixed.details.find((detail) => detail.referenceNo === 'MIX-LOCKED')?.allocations[0]?.overdue,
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
    expect(data.items.every((item) => item.knownOverdueAllocatedValueCents === null)).toBe(true);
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
});
