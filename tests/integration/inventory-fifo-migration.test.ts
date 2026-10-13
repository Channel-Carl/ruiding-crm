import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const migrationIndex = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith('0031_'));
const NOW = '2026-10-09T00:00:00.000Z';
async function legacy(db: D1Database) {
  expect(migrationIndex).toBeGreaterThan(0);
  await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, migrationIndex));
  await db.batch([
    db
      .prepare(
        `INSERT INTO account (id,username,username_normalized,password_algorithm,password_iterations,
      password_salt,password_hash,display_name,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at)
      VALUES (1,'fake-migration','fake-migration','pbkdf2-sha256',1000,'fake','fake','Fake',1,1,0,?,?,?)`,
      )
      .bind(NOW, NOW, NOW),
    db
      .prepare(
        `INSERT INTO product (id,brand,brand_normalized,model,model_normalized,name,category,inventory_mode,unit,
      creates_customer_asset,created_at,updated_at) VALUES (1,'FAKE','fake','MIGRATION','migration','Fake','test','batch','件',0,?,?)`,
      )
      .bind(NOW, NOW),
    db
      .prepare(
        `INSERT INTO supplier (id,name,normalized_name,created_at,updated_at) VALUES (1,'Fake','fake',?,?)`,
      )
      .bind(NOW, NOW),
    db
      .prepare(
        `INSERT INTO contract (id,contract_no,title,status,amount_cents,actual_amount_cents,owner_account_id,
      created_by_account_id,sign_date,created_at,updated_at) VALUES (1,'RD261009001','Fake','signed',100000,100000,1,1,'2026-10-09',?,?)`,
      )
      .bind(NOW, NOW),
    db
      .prepare(
        `INSERT INTO contract_item (id,contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,
      unit_price_cents,amount_cents,created_at,updated_at) VALUES (1,1,1,1,'FAKE','MIGRATION','Fake',2,10000,20000,?,?)`,
      )
      .bind(NOW, NOW),
    db
      .prepare(
        `INSERT INTO inventory_opening_balance (id,product_id,inventory_mode,quantity,unit_cost_cents,status,
      confirmed_by_account_id,inbound_date,created_at,updated_at) VALUES (39,1,'batch',7,284300,'confirmed',1,'2026-09-22',?,?)`,
      )
      .bind(NOW, NOW),
    db
      .prepare(
        `INSERT INTO purchase_order (id,order_no,supplier_id,status,owner_account_id,created_at,updated_at)
      VALUES (1,'FAKE-PO',1,'ordered',1,?,?)`,
      )
      .bind(NOW, NOW),
    db
      .prepare(
        `INSERT INTO purchase_order_item (id,purchase_order_id,product_id,ordered_quantity,unit_price_cents,total_price_cents,
      created_at,updated_at) VALUES (1,1,1,3,278900,836700,?,?)`,
      )
      .bind(NOW, NOW),
    db
      .prepare(
        `INSERT INTO goods_receipt (id,receipt_no,purchase_order_id,receipt_date,status,received_by_account_id,created_at,updated_at)
      VALUES (1,'FAKE-GR',1,'2026-09-30','confirmed',1,?,?)`,
      )
      .bind(NOW, NOW),
    db
      .prepare(
        `INSERT INTO goods_receipt_item (id,goods_receipt_id,purchase_order_item_id,quantity,inventory_mode,created_at,updated_at)
      VALUES (1,1,1,3,'batch',?,?)`,
      )
      .bind(NOW, NOW),
    db
      .prepare(
        `INSERT INTO inventory_batch (id,batch_no,product_id,receipt_item_id,on_hand_quantity,allocated_quantity,
      inbound_cost_cents,row_version,created_at,updated_at)
      VALUES (10,'FAKE-OB',1,NULL,7,2,284300,7,?,?),(15,'FAKE-RECEIPT',1,1,3,0,278900,2,?,?)`,
      )
      .bind(NOW, NOW, NOW, NOW),
    db
      .prepare(
        `INSERT INTO inventory_movement (movement_type,inventory_batch_id,quantity,from_custody_status,to_custody_status,
      reference_type,reference_id,created_by_account_id,created_at)
      VALUES ('receipt',10,7,'unknown','company','initial_import',39,1,?),('receipt',15,3,'supplier','company','goods_receipt',1,1,?)`,
      )
      .bind(NOW, NOW),
    db
      .prepare(
        `INSERT INTO supply_allocation (contract_item_id,allocation_source_type,inventory_batch_id,allocated_quantity,
      status,created_at,updated_at) VALUES (1,'on_hand_batch',10,2,'active',?,?)`,
      )
      .bind(NOW, NOW),
    db.prepare(`UPDATE sqlite_sequence SET seq=200 WHERE name='inventory_batch'`),
  ]);
}
async function children(db: D1Database) {
  const result = await db.batch([
    db.prepare('SELECT * FROM inventory_movement ORDER BY id'),
    db.prepare('SELECT * FROM supply_allocation ORDER BY id'),
  ]);
  return result.map((r) => r.results);
}

describe('Inbound-date migration preserves historical inventory', () => {
  it('backfills source business dates, preserves fields/FKs/sequence, and enforces real dates', async () => {
    const db = env.MIGRATION_INCR;
    await legacy(db);
    const before = (await db.prepare('SELECT * FROM inventory_batch ORDER BY id').all()).results;
    const beforeChildren = await children(db);
    const beforeFks = (await db.prepare('PRAGMA foreign_key_list(inventory_batch)').all()).results;
    await applyD1Migrations(db, env.TEST_MIGRATIONS);
    const after = (await db.prepare('SELECT * FROM inventory_batch ORDER BY id').all()).results;
    expect(after.map(({ inbound_date: _date, ...rest }) => rest)).toEqual(before);
    expect(after.map((row) => row.inbound_date)).toEqual(['2026-09-22', '2026-09-30']);
    expect(await children(db)).toEqual(beforeChildren);
    expect((await db.prepare('PRAGMA foreign_key_list(inventory_batch)').all()).results).toEqual(
      beforeFks,
    );
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    expect(
      (await db.prepare('PRAGMA index_list(inventory_batch)').all()).results.some(
        (r) => r.name === 'idx_inventory_batch_fifo',
      ),
    ).toBe(true);
    const add = (date: string | null) =>
      db
        .prepare(
          `INSERT INTO inventory_batch (batch_no,product_id,inbound_date,created_at,updated_at)
      VALUES ('FAKE-NEXT',1,?,?,?) RETURNING id`,
        )
        .bind(date, NOW, NOW)
        .first();
    await expect(add(null)).rejects.toThrow();
    await expect(add('2026-02-30')).rejects.toThrow();
    expect(await add('2026-10-09')).toEqual({ id: 201 });
  });

  it('rejects missing and conflicting origins atomically, without creation-date fallback', async () => {
    const db = env.MIGRATION_FRESH;
    await legacy(db);
    await db
      .prepare(
        `INSERT INTO inventory_batch (id,batch_no,product_id,on_hand_quantity,inbound_cost_cents,created_at,updated_at)
      VALUES (999,'FAKE-UNKNOWN',1,1,10000,?,?)`,
      )
      .bind(NOW, NOW)
      .run();
    const assertRollback = async () => {
      const before = (await db.prepare('SELECT * FROM inventory_batch ORDER BY id').all()).results;
      const beforeChildren = await children(db);
      await expect(applyD1Migrations(db, env.TEST_MIGRATIONS)).rejects.toThrow();
      expect((await db.prepare('SELECT * FROM inventory_batch ORDER BY id').all()).results).toEqual(
        before,
      );
      expect(await children(db)).toEqual(beforeChildren);
      expect(
        await db
          .prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE name='inventory_batch_new'`)
          .first(),
      ).toEqual({ n: 0 });
      expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    };
    await assertRollback();
    await db.prepare('DELETE FROM inventory_batch WHERE id=999').run();
    await db.batch([
      db
        .prepare(
          `INSERT INTO goods_receipt (id,receipt_no,purchase_order_id,receipt_date,status,received_by_account_id,created_at,updated_at)
        VALUES (2,'FAKE-GR-CONFLICT',1,'2026-10-01','confirmed',1,?,?)`,
        )
        .bind(NOW, NOW),
      db
        .prepare(
          `INSERT INTO inventory_movement (movement_type,inventory_batch_id,quantity,from_custody_status,to_custody_status,
        reference_type,reference_id,created_by_account_id,created_at) VALUES ('receipt',15,1,'supplier','company','goods_receipt',2,1,?)`,
        )
        .bind(NOW),
    ]);
    await assertRollback();
  });
});
