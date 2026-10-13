import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { DeliveryRepository } from '../../api/src/db/repositories/delivery.repository';
import { InventoryRepository } from '../../api/src/db/repositories/inventory.repository';
import { ProcurementRepository } from '../../api/src/db/repositories/procurement.repository';

const NOW = '2026-09-29T00:00:00.000Z';
const values = ['RD_001', 'RD%001', 'RD\\001', 'RDABC001', "RD'001", '中文设备'];
const inventory = new InventoryRepository(env.DB);
const procurement = new ProcurementRepository(env.DB);
const delivery = new DeliveryRepository(env.DB);

beforeAll(async () => {
  await env.DB.prepare(
    `INSERT INTO account (
    id, username, username_normalized, password_algorithm, password_iterations,
    password_salt, password_hash, display_name, password_changed_at, created_at, updated_at
  ) VALUES (97500, 'literal-search', 'literal-search', 'pbkdf2-sha256', 1000,
    'test-salt', 'test-hash', '虚构搜索测试', ?, ?, ?)`,
  )
    .bind(NOW, NOW, NOW)
    .run();
  await env.DB.prepare(
    `INSERT INTO contract (
    id, contract_no, title, amount_cents, owner_account_id, created_by_account_id, created_at, updated_at
  ) VALUES (97500, 'RD260999999', '虚构搜索测试合同', 0, 97500, 97500, ?, ?)`,
  )
    .bind(NOW, NOW)
    .run();

  for (const [index, value] of values.entries()) {
    const id = 97501 + index;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO product (
        id, brand, brand_normalized, model, model_normalized, name, category, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, '测试', ?, ?)`,
      ).bind(id, value, value, value, value, value, NOW, NOW),
      env.DB.prepare(
        `INSERT INTO supplier (id, name, normalized_name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)`,
      ).bind(id, value, value, NOW, NOW),
      env.DB.prepare(
        `INSERT INTO inventory_item (
        id, brand, model, serial_no, normalized_serial_no, product_id, inbound_date, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, '2026-09-29', ?, ?)`,
      ).bind(id, value, value, value, value, id, NOW, NOW),
      env.DB.prepare(
        `INSERT INTO inventory_batch (id, batch_no, product_id, inbound_date, created_at, updated_at)
        VALUES (?, ?, ?, '2026-09-29', ?, ?)`,
      ).bind(id, value, id, NOW, NOW),
      env.DB.prepare(
        `INSERT INTO purchase_order (
        id, order_no, supplier_id, owner_account_id, created_at, updated_at
      ) VALUES (?, ?, ?, 97500, ?, ?)`,
      ).bind(id, value, id, NOW, NOW),
      env.DB.prepare(
        `INSERT INTO delivery_order (
        id, delivery_no, contract_id, tracking_no, recipient_name, created_at, updated_at
      ) VALUES (?, ?, 97500, ?, ?, ?, ?)`,
      ).bind(id, value, value, value, NOW, NOW),
    ]);
  }
});

const searches = [
  {
    name: '库存实物',
    expectedPageIds: [97503, 97502],
    list: (q: string, page = 1, pageSize = 20) => inventory.listItems({ q, page, pageSize }),
  },
  {
    name: '库存批次',
    expectedPageIds: [97503, 97504],
    list: (q: string, page = 1, pageSize = 20) => inventory.listBatches({ q, page, pageSize }),
  },
  {
    name: '采购单',
    expectedPageIds: [97503, 97502],
    list: (q: string, page = 1, pageSize = 20) =>
      procurement.listPurchaseOrders({ q, page, pageSize, includeArchived: false }),
  },
  {
    name: '发货单',
    expectedPageIds: [97503, 97502],
    list: (q: string, page = 1, pageSize = 20) =>
      delivery.listDeliveryOrders({ q, page, pageSize }),
  },
];

describe.each(searches)('$name literal search', ({ list, expectedPageIds }) => {
  it.each(values)('matches literal %s without expanding wildcards', async (q) => {
    const result = await list(q);
    expect(result.total).toBe(1);
    expect(result.items.map((item) => item.id)).toEqual([97501 + values.indexOf(q)]);
  });

  it('keeps normal substring search, total and pagination aligned', async () => {
    const result = await list('RD', 2, 2);
    expect(result.total).toBe(5);
    expect(result.items.map((item) => item.id)).toEqual(expectedPageIds);
  });

  it('does not interpret SQL syntax in the bound search text', async () => {
    const result = await list("' OR 1=1 --");
    expect(result.total).toBe(0);
    expect(result.items).toEqual([]);
  });
});
