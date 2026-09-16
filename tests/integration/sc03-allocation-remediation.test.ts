import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { sha256Hex } from '../../api/src/lib/crypto';

const NOW = '2026-09-12T16:00:00.000Z';
const origin = env.APP_ORIGIN ?? 'https://preview.crm.reading.trade';
let sequence = 0;

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Origin')) headers.set('Origin', origin);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://preview.crm.reading.trade${path}`, { ...init, headers }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function createUser(modules: string[]): Promise<{ accountId: number; cookie: string }> {
  sequence += 1;
  const username = `allocation-remediation-${sequence}`;
  const account = await env.DB.prepare(
    `INSERT INTO account (
         username, username_normalized, password_algorithm, password_iterations,
         password_salt, password_hash, display_name, is_admin, is_active,
         must_change_password, password_changed_at, row_version, created_at, updated_at
       ) VALUES (?, ?, 'pbkdf2-sha256', 1000, 's', 'h', ?, 0, 1, 0, ?, 1, ?, ?)
       RETURNING id`,
  )
    .bind(username, username, username, NOW, NOW, NOW)
    .first<{ id: number }>();
  const accountId = account!.id;
  for (const moduleName of modules) {
    await env.DB.prepare(
      `INSERT INTO account_permission (
           account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id
         ) VALUES (?, ?, 1, 1, 0, ?, ?)`,
    )
      .bind(accountId, moduleName, NOW, accountId)
      .run();
  }
  const token = `token-${username}`;
  const tokenHash = await sha256Hex(token);
  await env.DB.prepare(
    `INSERT INTO session (
         account_id, token_hash, expires_at, absolute_expires_at, created_at, last_seen_at
       ) VALUES (?, ?, '2026-12-31T00:00:00.000Z', '2026-12-31T00:00:00.000Z', ?, ?)`,
  )
    .bind(accountId, tokenHash, NOW, NOW)
    .run();
  return { accountId, cookie: `${SESSION_COOKIE_NAME}=${token}` };
}

async function createProduct(suffix: string, inventoryMode: 'serial' | 'batch' = 'serial') {
  const row = await env.DB.prepare(
    `INSERT INTO product (
         brand, brand_normalized, model, model_normalized, name, category,
         inventory_mode, unit, creates_customer_asset, is_active, row_version, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'instrument', ?, '台', 1, 1, 1, ?, ?)
       RETURNING id`,
  )
    .bind(
      `RB-${suffix}`,
      `RB-${suffix}`,
      `M-${suffix}`,
      `M-${suffix}`,
      `整改测试产品-${suffix}`,
      inventoryMode,
      NOW,
      NOW,
    )
    .first<{ id: number }>();
  return row!.id;
}

async function createContractItem(
  actorId: number,
  productId: number,
  quantity: number,
  suffix: number,
) {
  const contract = await env.DB.prepare(
    `INSERT INTO contract (
         contract_no, title, status, sign_date, amount_cents, actual_amount_cents,
         owner_account_id, created_by_account_id, row_version, created_at, updated_at
       ) VALUES (?, ?, 'performing', '2026-09-12', 10000, 10000, ?, ?, 1, ?, ?)
       RETURNING id`,
  )
    .bind(
      `RD26912${String(suffix).padStart(4, '0')}`,
      `履约整改合同-${suffix}`,
      actorId,
      actorId,
      NOW,
      NOW,
    )
    .first<{ id: number }>();
  const item = await env.DB.prepare(
    `INSERT INTO contract_item (
         contract_id, seq_no, product_id, brand_snapshot, model_snapshot, description,
         quantity, unit_price_cents, amount_cents, created_at, updated_at
       ) VALUES (?, 1, ?, 'RB', 'MODEL', '履约整改明细', ?, 10000, 10000, ?, ?)
       RETURNING id`,
  )
    .bind(contract!.id, productId, quantity, NOW, NOW)
    .first<{ id: number }>();
  return { contractId: contract!.id, contractItemId: item!.id };
}

describe('SC-03 审计整改：供应分配、履约缺口和首页权限', () => {
  it('普通库存角色可访问分配接口，来源类型与货物身份必须唯一对应', async () => {
    const user = await createUser(['inventory']);
    const list = await call('/api/v1/supply-allocations', { headers: { Cookie: user.cookie } });
    expect(list.status).toBe(200);

    const invalid = await call('/api/v1/supply-allocations', {
      method: 'POST',
      headers: { Cookie: user.cookie },
      body: JSON.stringify({
        contractItemId: 1,
        allocationSourceType: 'on_hand_item',
        inventoryItemId: 1,
        inventoryBatchId: 1,
        allocatedQuantity: 1,
      }),
    });
    expect(invalid.status).toBe(422);
  });

  it('拒绝跨产品、非待售、非合格现货和非已下单采购来源', async () => {
    const user = await createUser(['inventory']);
    const productId = await createProduct('IDENTITY-A');
    const otherProductId = await createProduct('IDENTITY-B');
    const { contractItemId } = await createContractItem(user.accountId, productId, 4, 9101);

    const source = await env.DB.prepare(
      `INSERT INTO inventory_item (
           brand, model, serial_no, normalized_serial_no, product_id, ownership,
           custody_status, intended_use, quality_status, inbound_date, row_version, created_at, updated_at
         ) VALUES ('RB', 'M', 'IDENTITY-OTHER', 'IDENTITY-OTHER', ?, 'company',
                   'company', 'sale', 'qualified', '2026-01-01', 1, ?, ?)
         RETURNING id`,
    )
      .bind(otherProductId, NOW, NOW)
      .first<{ id: number }>();
    const mismatch = await call('/api/v1/supply-allocations', {
      method: 'POST',
      headers: { Cookie: user.cookie },
      body: JSON.stringify({
        contractItemId,
        allocationSourceType: 'on_hand_item',
        inventoryItemId: source!.id,
        allocatedQuantity: 1,
      }),
    });
    expect(mismatch.status).toBe(422);
    expect(((await mismatch.json()) as any).error.code).toBe('INVENTORY_ITEM_UNAVAILABLE');

    await env.DB.prepare(
      `UPDATE inventory_item SET product_id = ?, intended_use = 'demo' WHERE id = ?`,
    )
      .bind(productId, source!.id)
      .run();
    const demo = await call('/api/v1/supply-allocations', {
      method: 'POST',
      headers: { Cookie: user.cookie },
      body: JSON.stringify({
        contractItemId,
        allocationSourceType: 'on_hand_item',
        inventoryItemId: source!.id,
        allocatedQuantity: 1,
      }),
    });
    expect(demo.status).toBe(422);

    const batchProductId = await createProduct('IDENTITY-BATCH', 'batch');
    const batchContract = await createContractItem(user.accountId, batchProductId, 1, 9192);
    const unavailableBatch = await env.DB.prepare(
      `INSERT INTO inventory_batch (
         batch_no, product_id, on_hand_quantity, allocated_quantity, ownership,
         custody_status, intended_use, quality_status, row_version, created_at, updated_at
       ) VALUES ('IDENTITY-PENDING-BATCH', ?, 2, 0, 'company', 'company', 'sale',
                 'pending_inspection', 1, ?, ?) RETURNING id`,
    )
      .bind(batchProductId, NOW, NOW)
      .first<{ id: number }>();
    const pendingBatch = await call('/api/v1/supply-allocations', {
      method: 'POST',
      headers: { Cookie: user.cookie },
      body: JSON.stringify({
        contractItemId: batchContract.contractItemId,
        allocationSourceType: 'on_hand_batch',
        inventoryBatchId: unavailableBatch!.id,
        allocatedQuantity: 1,
      }),
    });
    expect(pendingBatch.status).toBe(422);
    expect(((await pendingBatch.json()) as any).error.code).toBe('INVENTORY_ITEM_UNAVAILABLE');

    const supplier = await env.DB.prepare(
      `INSERT INTO supplier (name, normalized_name, is_active, row_version, created_at, updated_at)
       VALUES ('整改草稿供应商', '整改草稿供应商', 1, 1, ?, ?) RETURNING id`,
    )
      .bind(NOW, NOW)
      .first<{ id: number }>();
    const po = await env.DB.prepare(
      `INSERT INTO purchase_order (
         order_no, supplier_id, status, total_amount_cents, owner_account_id,
         row_version, created_at, updated_at
       ) VALUES ('PO-RB-DRAFT', ?, 'draft', 10000, ?, 1, ?, ?) RETURNING id`,
    )
      .bind(supplier!.id, user.accountId, NOW, NOW)
      .first<{ id: number }>();
    const poItem = await env.DB.prepare(
      `INSERT INTO purchase_order_item (
         purchase_order_id, product_id, ordered_quantity, unit_price_cents,
         total_price_cents, created_at, updated_at
       ) VALUES (?, ?, 1, 10000, 10000, ?, ?) RETURNING id`,
    )
      .bind(po!.id, productId, NOW, NOW)
      .first<{ id: number }>();
    const draftPurchase = await call('/api/v1/supply-allocations', {
      method: 'POST',
      headers: { Cookie: user.cookie },
      body: JSON.stringify({
        contractItemId,
        allocationSourceType: 'purchase_item',
        purchaseOrderItemId: poItem!.id,
        allocatedQuantity: 1,
      }),
    });
    expect(draftPurchase.status).toBe(409);
    expect(((await draftPurchase.json()) as any).error.code).toBe('SUPPLY_ALLOCATION_CONFLICT');
  });

  it('并发锁定最后一份合同缺口时仅一方成功', async () => {
    const user = await createUser(['inventory']);
    const productId = await createProduct('GAP-RACE');
    const { contractItemId } = await createContractItem(user.accountId, productId, 1, 9102);
    const itemIds: number[] = [];
    for (const serial of ['GAP-RACE-1', 'GAP-RACE-2']) {
      const item = await env.DB.prepare(
        `INSERT INTO inventory_item (
           brand, model, serial_no, normalized_serial_no, product_id, ownership,
           custody_status, intended_use, quality_status, inbound_date, row_version, created_at, updated_at
         ) VALUES ('RB', 'M', ?, ?, ?, 'company', 'company', 'sale', 'qualified', '2026-01-01', 1, ?, ?)
         RETURNING id`,
      )
        .bind(serial, serial, productId, NOW, NOW)
        .first<{ id: number }>();
      itemIds.push(item!.id);
    }

    const responses = await Promise.all(
      itemIds.map((inventoryItemId) =>
        call('/api/v1/supply-allocations', {
          method: 'POST',
          headers: { Cookie: user.cookie },
          body: JSON.stringify({
            contractItemId,
            allocationSourceType: 'on_hand_item',
            inventoryItemId,
            allocatedQuantity: 1,
          }),
        }),
      ),
    );
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(
      responses.filter((response) => response.status === 409 || response.status === 422),
    ).toHaveLength(1);
    const active = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM supply_allocation WHERE contract_item_id = ? AND status = 'active'`,
    )
      .bind(contractItemId)
      .first<{ count: number }>();
    expect(active?.count).toBe(1);
  });

  it('批次最后一件并发分配不超卖，账实不一致时释放原子回滚', async () => {
    const user = await createUser(['inventory']);
    const productId = await createProduct('BATCH-RACE', 'batch');
    const first = await createContractItem(user.accountId, productId, 1, 9103);
    const second = await createContractItem(user.accountId, productId, 1, 9104);
    const batch = await env.DB.prepare(
      `INSERT INTO inventory_batch (
         batch_no, product_id, on_hand_quantity, allocated_quantity, ownership,
         custody_status, intended_use, quality_status, row_version, created_at, updated_at
       ) VALUES ('BATCH-RACE-ONE', ?, 1, 0, 'company', 'company', 'sale', 'qualified', 1, ?, ?)
       RETURNING id`,
    )
      .bind(productId, NOW, NOW)
      .first<{ id: number }>();

    const responses = await Promise.all(
      [first, second].map(({ contractItemId }) =>
        call('/api/v1/supply-allocations', {
          method: 'POST',
          headers: { Cookie: user.cookie },
          body: JSON.stringify({
            contractItemId,
            allocationSourceType: 'on_hand_batch',
            inventoryBatchId: batch!.id,
            allocatedQuantity: 1,
          }),
        }),
      ),
    );
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    const balance = await env.DB.prepare(
      `SELECT allocated_quantity FROM inventory_batch WHERE id = ?`,
    )
      .bind(batch!.id)
      .first<{ allocated_quantity: number }>();
    expect(balance?.allocated_quantity).toBe(1);
    const allocation = await env.DB.prepare(
      `SELECT id FROM supply_allocation WHERE inventory_batch_id = ? AND status = 'active'`,
    )
      .bind(batch!.id)
      .first<{ id: number }>();

    await env.DB.prepare(`UPDATE inventory_batch SET allocated_quantity = 0 WHERE id = ?`)
      .bind(batch!.id)
      .run();
    const release = await call(`/api/v1/supply-allocations/${allocation!.id}/release`, {
      method: 'POST',
      headers: { Cookie: user.cookie },
      body: JSON.stringify({ reason: '测试账实不一致守卫' }),
    });
    expect(release.status).toBe(409);
    const stillActive = await env.DB.prepare(`SELECT status FROM supply_allocation WHERE id = ?`)
      .bind(allocation!.id)
      .first<{ status: string }>();
    expect(stillActive?.status).toBe('active');
  });

  it('有效供应分配可原子重分配到相同产品且仍有缺口的合同明细', async () => {
    const user = await createUser(['inventory']);
    const productId = await createProduct('REASSIGN');
    const sourceContract = await createContractItem(user.accountId, productId, 1, 9193);
    const targetContract = await createContractItem(user.accountId, productId, 1, 9194);
    const item = await env.DB.prepare(
      `INSERT INTO inventory_item (
         brand, model, serial_no, normalized_serial_no, product_id, ownership,
         custody_status, intended_use, quality_status, inbound_date, row_version, created_at, updated_at
       ) VALUES ('RB', 'REASSIGN', 'REASSIGN-001', 'REASSIGN-001', ?, 'company',
         'company', 'sale', 'qualified', '2026-01-01', 1, ?, ?) RETURNING id`,
    ).bind(productId, NOW, NOW).first<{ id: number }>();
    const created = await call('/api/v1/supply-allocations', {
      method: 'POST',
      headers: { Cookie: user.cookie },
      body: JSON.stringify({
        contractItemId: sourceContract.contractItemId,
        allocationSourceType: 'on_hand_item',
        inventoryItemId: item!.id,
        allocatedQuantity: 1,
      }),
    });
    expect(created.status).toBe(201);
    const allocationId = ((await created.json()) as { data: { id: number } }).data.id;

    const reassigned = await call(`/api/v1/supply-allocations/${allocationId}/reassign`, {
      method: 'POST',
      headers: { Cookie: user.cookie },
      body: JSON.stringify({
        targetContractItemId: targetContract.contractItemId,
        reason: '调整合同履约优先级',
      }),
    });
    expect(reassigned.status).toBe(200);
    const allocation = await env.DB.prepare(
      `SELECT contract_item_id FROM supply_allocation WHERE id = ?`,
    ).bind(allocationId).first<{ contract_item_id: number }>();
    expect(allocation?.contract_item_id).toBe(targetContract.contractItemId);
  });
});
