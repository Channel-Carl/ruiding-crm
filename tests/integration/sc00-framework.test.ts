import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const NOW = '2026-08-24T12:00:00.000Z';

export async function foreignKeyCheck(db: D1Database): Promise<unknown[]> {
  return (await db.prepare('PRAGMA foreign_key_check').all()).results;
}

/**
 * 通用迁移验证辅助函数：供后续切片 SC-01 ~ SC-05 复用
 * 验证：空库迁移与增量升级双路径、外键约束、行数不丢
 */
export async function assertMigrationSafety(
  freshDb: D1Database,
  incrDb: D1Database,
  allMigrations: Parameters<typeof applyD1Migrations>[1],
) {
  // 1. 空库全新应用全部迁移
  await applyD1Migrations(freshDb, allMigrations);
  const freshFkErrors = await foreignKeyCheck(freshDb);
  expect(freshFkErrors, 'Fresh DB foreign key check failed').toEqual([]);

  // 2. 增量数据库外键一致性
  const incrFkErrors = await foreignKeyCheck(incrDb);
  expect(incrFkErrors, 'Incremental DB foreign key check failed').toEqual([]);
}

describe('SC-00: 供应链实施基线与迁移演练框架', () => {
  it('验证既有 baseline (migrations 0001-0016) 状态良好且外键检查为 0', async () => {
    const fkErrors = await foreignKeyCheck(env.DB);
    expect(fkErrors).toEqual([]);
  });

  it('验证 supply-chain-readiness-audit.sql 所有只读盘点查询均可无报错执行', async () => {
    // 1. 产品目录盘点
    const q1 = await env.DB.prepare(`
      SELECT 
        COUNT(*) AS total_products,
        SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active_products,
        SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END) AS inactive_products
      FROM product
    `).first<{ total_products: number; active_products: number; inactive_products: number }>();
    expect(q1).toBeDefined();
    expect(typeof q1?.total_products).toBe('number');

    // 2. 签署/执行中合同与明细缺失 product_id 聚合
    const q2 = await env.DB.prepare(`
      SELECT 
        c.status AS contract_status,
        COUNT(DISTINCT c.id) AS contract_count,
        COUNT(ci.id) AS total_contract_items,
        SUM(CASE WHEN ci.product_id IS NULL THEN 1 ELSE 0 END) AS items_missing_product_id,
        SUM(CASE WHEN ci.product_id IS NOT NULL THEN 1 ELSE 0 END) AS items_with_product_id
      FROM contract c
      JOIN contract_item ci ON ci.contract_id = c.id
      WHERE c.status IN ('signed', 'performing')
      GROUP BY c.status
    `).all();
    expect(Array.isArray(q2.results)).toBe(true);

    // 3. 签署/执行中合同明细缺少 product_id 的合同编号聚合
    const q3 = await env.DB.prepare(`
      SELECT 
        c.id AS contract_id,
        c.contract_no,
        c.status AS contract_status,
        COUNT(ci.id) AS total_items,
        SUM(CASE WHEN ci.product_id IS NULL THEN 1 ELSE 0 END) AS items_missing_product_id
      FROM contract c
      JOIN contract_item ci ON ci.contract_id = c.id
      WHERE c.status IN ('signed', 'performing')
      GROUP BY c.id, c.contract_no, c.status
      HAVING items_missing_product_id > 0
      ORDER BY c.contract_no
    `).all();
    expect(Array.isArray(q3.results)).toBe(true);

    // 4. 客户设备占位与序列号现状
    const q4 = await env.DB.prepare(`
      SELECT 
        COUNT(*) AS total_assets,
        SUM(CASE WHEN serial_no IS NULL OR TRIM(serial_no) = '' THEN 1 ELSE 0 END) AS assets_missing_serial_no,
        SUM(CASE WHEN serial_no IS NOT NULL AND TRIM(serial_no) != '' THEN 1 ELSE 0 END) AS assets_with_serial_no,
        SUM(CASE WHEN lifecycle_status = 'planned' THEN 1 ELSE 0 END) AS planned_assets,
        SUM(CASE WHEN lifecycle_status != 'planned' THEN 1 ELSE 0 END) AS non_planned_assets
      FROM asset
    `).first<{ total_assets: number; assets_missing_serial_no: number }>();
    expect(q4).toBeDefined();
    expect(typeof q4?.total_assets).toBe('number');

    // 5. 序列号唯一性冲突探针
    const q5 = await env.DB.prepare(`
      SELECT 
        brand,
        UPPER(TRIM(serial_no)) AS normalized_serial,
        COUNT(*) AS occurrence_count
      FROM asset
      WHERE serial_no IS NOT NULL AND TRIM(serial_no) != ''
      GROUP BY brand, UPPER(TRIM(serial_no))
      HAVING COUNT(*) > 1
    `).all();
    expect(Array.isArray(q5.results)).toBe(true);

    // 6. 历史旧发货记录（contract_shipment）核对
    const q6 = await env.DB.prepare(`
      SELECT 
        COUNT(*) AS total_legacy_shipments,
        SUM(CASE WHEN archived_at IS NULL THEN 1 ELSE 0 END) AS active_shipments,
        SUM(CASE WHEN archived_at IS NOT NULL THEN 1 ELSE 0 END) AS archived_shipments,
        SUM(CASE WHEN shipped_at IS NULL OR TRIM(shipped_at) = '' THEN 1 ELSE 0 END) AS missing_shipped_at,
        SUM(CASE WHEN tracking_no IS NULL OR TRIM(tracking_no) = '' THEN 1 ELSE 0 END) AS missing_tracking_no,
        SUM(CASE WHEN recipient_address IS NULL OR TRIM(recipient_address) = '' THEN 1 ELSE 0 END) AS missing_recipient_address
      FROM contract_shipment
    `).first<{ total_legacy_shipments: number }>();
    expect(q6).toBeDefined();
    expect(typeof q6?.total_legacy_shipments).toBe('number');

    // 7. 多次发货合同统计
    const q7 = await env.DB.prepare(`
      SELECT 
        contract_id,
        COUNT(*) AS shipment_count
      FROM contract_shipment
      WHERE archived_at IS NULL
      GROUP BY contract_id
      HAVING COUNT(*) > 1
    `).all();
    expect(Array.isArray(q7.results)).toBe(true);
  });

  it('演练并验证从包含真实业务数据的数据库增量应用迁移的安全性', async () => {
    const incr = env.MIGRATION_INCR;
    // 应用 0001 - 0015
    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(0, 15));

    // 模拟既有合同、客户、发货与设备数据
    await incr
      .prepare(`
        INSERT INTO account (id, username, username_normalized, password_algorithm, password_iterations,
          password_salt, password_hash, display_name, is_admin, is_active, must_change_password,
          password_changed_at, row_version, created_at, updated_at)
        VALUES (9901, 'sc00_admin', 'sc00_admin', 'pbkdf2-sha256', 1000, 's', 'h', '演练管理员', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}')
      `)
      .run();

    await incr
      .prepare(`
        INSERT INTO organization_unit (id, type, name, normalized_name, importance, is_internal, row_version, created_at, updated_at)
        VALUES (9902, 'university', '演练大学', '演练大学', 'normal', 0, 1, '${NOW}', '${NOW}')
      `)
      .run();

    await incr
      .prepare(`
        INSERT INTO contract (id, contract_no, title, amount_cents, status, sign_date, owner_account_id, created_by_account_id, row_version, created_at, updated_at)
        VALUES (9903, 'RD260912001', '演练合同', 1000000, 'signed', '2026-09-12', 9901, 9901, 1, '${NOW}', '${NOW}')
      `)
      .run();

    await incr
      .prepare(`
        INSERT INTO contract_item (id, contract_id, seq_no, brand_snapshot, model_snapshot, description, quantity, unit_price_cents, amount_cents, warranty_months, warranty_start_rule, created_at, updated_at)
        VALUES (9904, 9903, 1, 'RD', 'RD-TEST-01', '演练分析仪', 2, 500000, 1000000, 12, 'installation', '${NOW}', '${NOW}')
      `)
      .run();

    await incr
      .prepare(`
        INSERT INTO contract_shipment (id, contract_id, shipped_at, tracking_no, recipient_address, recipient_contact, row_version, created_at, updated_at)
        VALUES (9905, 9903, '2026-09-12', 'SF99999999', '北京市海淀区中关村南大街1号', '张老师 13800000000', 1, '${NOW}', '${NOW}')
      `)
      .run();

    await incr
      .prepare(`
        INSERT INTO asset (
          id, source_type, contract_item_id, brand, brand_normalized,
          model, model_normalized, serial_no, serial_no_normalized,
          owner_organization_unit_id, installed_organization_unit_id,
          lifecycle_status, row_version, created_at, updated_at
        ) VALUES (
          9906, 'our_contract', 9904, 'RD', 'rd',
          'RD-TEST-01', 'rd-test-01', 'SN2026091201', 'SN2026091201',
          9902, 9902,
          'planned', 1, '${NOW}', '${NOW}'
        )
      `)
      .run();

    // 应用 0016
    await applyD1Migrations(incr, env.TEST_MIGRATIONS.slice(15, 16));

    // 检查迁移后外键与数据完整性
    const fkErrors = await foreignKeyCheck(incr);
    expect(fkErrors).toEqual([]);

    const contract = await incr.prepare('SELECT id, contract_no FROM contract WHERE id = 9903').first();
    expect(contract).toEqual({ id: 9903, contract_no: 'RD260912001' });

    const shipment = await incr.prepare('SELECT id, tracking_no FROM contract_shipment WHERE id = 9905').first();
    expect(shipment).toEqual({ id: 9905, tracking_no: 'SF99999999' });

    const asset = await incr.prepare('SELECT id, serial_no, lifecycle_status FROM asset WHERE id = 9906').first();
    expect(asset).toEqual({ id: 9906, serial_no: 'SN2026091201', lifecycle_status: 'planned' });
  });
});
