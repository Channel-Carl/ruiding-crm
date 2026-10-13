import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';

it('0032 preserves legacy products, references, costs and sequences while extending identity', async () => {
  const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith('0032_'));
  expect(index).toBeGreaterThan(0);
  const db = env.MIGRATION_INCR;
  await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index));
  await db.batch([
    db.prepare(`INSERT INTO product (id,brand,brand_normalized,model,model_normalized,name,category,inventory_mode,created_at,updated_at)
      VALUES (789,'FAKE','fake','MODEL','model','虚构迁移样例','instrument','serial','2026-10-13','2026-10-13')`),
    db.prepare(`INSERT INTO inventory_item (id,brand,model,serial_no,normalized_serial_no,product_id,inbound_date,inbound_cost_cents,created_at,updated_at)
      VALUES (888,'FAKE','MODEL','SN-TEST','sntest',789,'2026-10-13',12345,'2026-10-13','2026-10-13')`),
  ]);
  const product = await db.prepare('SELECT * FROM product WHERE id=789').first();
  const inventory = await db.prepare('SELECT * FROM inventory_item WHERE id=888').first();
  const sequence = (
    await db
      .prepare("SELECT seq FROM sqlite_sequence WHERE name='product'")
      .first<{ seq: number }>()
  )?.seq;
  await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(index));
  const after = await db
    .prepare('SELECT * FROM product WHERE id=789')
    .first<Record<string, unknown>>();
  const { specification, specification_normalized, ...oldColumns } = after!;
  expect(specification).toBe('');
  expect(specification_normalized).toBe('');
  expect(oldColumns).toEqual(product);
  expect(await db.prepare('SELECT * FROM inventory_item WHERE id=888').first()).toEqual(inventory);
  expect(
    (
      await db
        .prepare("SELECT seq FROM sqlite_sequence WHERE name='product'")
        .first<{ seq: number }>()
    )?.seq,
  ).toBe(sequence);
  expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  await db
    .prepare(
      `INSERT INTO product (brand,brand_normalized,model,model_normalized,specification,specification_normalized,name,category,created_at,updated_at)
    VALUES ('FAKE','fake','MODEL','model','另一配置','另一配置','虚构变体','instrument','2026-10-13','2026-10-13')`,
    )
    .run();
  expect(
    (await db.prepare('SELECT COUNT(*) AS count FROM product').first<{ count: number }>())?.count,
  ).toBe(2);
});
