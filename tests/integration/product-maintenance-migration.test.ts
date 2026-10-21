import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';

it('0036 preserves existing plan rounds, follow-up, associations and archive state', async () => {
  const db = env.MIGRATION_FRESH;
  const migrations = env.TEST_MIGRATIONS;
  const boundary = migrations.findIndex((migration) => migration.name.startsWith('0036'));
  expect(boundary).toBeGreaterThan(0);
  await applyD1Migrations(db, migrations.slice(0, boundary));
  const now = '2026-10-19T00:00:00.000Z';
  await db
    .prepare(
      `INSERT INTO organization_unit(id,type,name,normalized_name,created_at,updated_at)
    VALUES (1,'university','迁移测试大学','迁移测试大学',?,?)`,
    )
    .bind(now, now)
    .run();
  await db
    .prepare(
      `INSERT INTO asset(id,source_type,brand,brand_normalized,model,model_normalized,
    owner_organization_unit_id,installed_organization_unit_id,warranty_start_date,warranty_until,created_at,updated_at)
    VALUES(1,'unknown','旧设备','旧设备','M1','M1',1,1,'2020-01-31','2030-01-31',?,?)`,
    )
    .bind(now, now)
    .run();
  await db
    .prepare(
      `INSERT INTO asset_maintenance_plan(asset_id,title,kind,interval_months,enabled,completed_cycles,last_completed_date,
    followup_status,followup_note,deferred_until,row_version,created_at,updated_at,archived_at)
    VALUES(1,'保留旧校准','calibration',12,0,3,'2023-01-31','deferred','保留跟进证据','2027-01-01',7,?,?,?)`,
    )
    .bind(now, now, now)
    .run();
  const before = (await db.prepare('SELECT * FROM asset_maintenance_plan').all()).results;
  await applyD1Migrations(db, migrations.slice(boundary, boundary + 1));
  const after = (await db.prepare('SELECT * FROM asset_maintenance_plan').all()).results;
  expect(after).toEqual(
    before.map((plan) => ({
      ...plan,
      source_product_id: null,
      source_config_version: null,
      source_operation_id: null,
    })),
  );
  expect((await db.prepare('SELECT * FROM product_maintenance_config').all()).results).toEqual([]);
  expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
});
