import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const NOW = '2026-08-24T01:00:00.000Z';

interface BaseRows {
  accountId: number;
  orgId: number;
  contactId: number;
  productId: number;
}

let baseRows: BaseRows | null = null;

async function ensureBaseRows(): Promise<BaseRows> {
  if (baseRows) {
    return baseRows;
  }
  await env.DB
    .prepare(
      `INSERT OR IGNORE INTO account (
      id, username, username_normalized, password_algorithm, password_iterations,
      password_salt, password_hash, display_name, is_admin, is_active,
      must_change_password, password_changed_at, row_version, created_at, updated_at
    ) VALUES (1, 'root', 'root', 'pbkdf2-sha256', 1000, 's', 'h', '管理员', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}')`,
    )
    .run();
  await env.DB
    .prepare(
      `INSERT OR IGNORE INTO organization_unit (
      id, type, name, normalized_name, importance, is_internal,
      row_version, created_at, updated_at
    ) VALUES (1, 'university', '约束测试大学', '约束测试大学', 'normal', 0, 1, '${NOW}', '${NOW}')`,
    )
    .run();
  await env.DB
    .prepare(`INSERT OR IGNORE INTO contact (id, name, row_version, created_at, updated_at) VALUES (1, '约老师', 1, '${NOW}', '${NOW}')`)
    .run();
  await env.DB
    .prepare(
      `INSERT OR IGNORE INTO product (id, brand, brand_normalized, model, model_normalized, name, category, is_active, row_version, created_at, updated_at)
       VALUES (1, 'EcoFlux', 'ecoflux', 'EF-100', 'ef-100', '通量仪', '通量', 1, 1, '${NOW}', '${NOW}')`,
    )
    .run();
  const account = await env.DB.prepare('SELECT id FROM account ORDER BY id LIMIT 1').first<{ id: number }>();
  const org = await env.DB
    .prepare("SELECT id FROM organization_unit WHERE name = '约束测试大学'")
    .first<{ id: number }>();
  const contact = await env.DB.prepare("SELECT id FROM contact WHERE name = '约老师'").first<{ id: number }>();
  const product = await env.DB.prepare("SELECT id FROM product WHERE model = 'EF-100'").first<{ id: number }>();
  baseRows = {
    accountId: account?.id ?? 1,
    orgId: org?.id ?? 1,
    contactId: contact?.id ?? 1,
    productId: product?.id ?? 1,
  };
  return baseRows;
}

async function rejected(sql: string): Promise<void> {
  let threw = false;
  try {
    await env.DB.prepare(sql).run();
  } catch {
    threw = true;
  }
  expect(threw, `expected rejection: ${sql}`).toBe(true);
}

describe('slice-02 database constraint rejections (2A04, slice-06 unified schema)', () => {
  it('rejects invalid opportunity status field combinations', async () => {
    const base = await ensureBaseRows();
    const head =
      "title, organization_unit_id, owner_account_id, status, stage, amount_cents, win_probability, source";

    // open with hold_reason is contradictory
    await rejected(
      `INSERT INTO opportunity (${head}, hold_reason, created_at, updated_at)
       VALUES ('open带hold原因', ${base.orgId}, ${base.accountId}, 'open', 'lead', 0, 5, 'website', '原因', '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity (${head}, won_date, created_at, updated_at)
       VALUES ('won缺日期', ${base.orgId}, ${base.accountId}, 'won', 'commercial', 0, 95, 'website', NULL, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity (${head}, lost_date, lost_reason, hold_reason, created_at, updated_at)
       VALUES ('lost缺原因', ${base.orgId}, ${base.accountId}, 'lost', 'lead', 0, 15, 'website', '2026-06-30', NULL, NULL, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity (${head}, hold_reason, won_date, created_at, updated_at)
       VALUES ('onhold多字段', ${base.orgId}, ${base.accountId}, 'on_hold', 'lead', 0, 25, 'website', '暂停', '2026-07-01', '${NOW}', '${NOW}')`,
    );
    // probability bounds, negative amount, illegal enums
    await rejected(
      `INSERT INTO opportunity (${head}, created_at, updated_at)
       VALUES ('概率越界', ${base.orgId}, ${base.accountId}, 'open', 'lead', 0, 101, 'website', '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity (title, organization_unit_id, owner_account_id, amount_cents, win_probability, source, created_at, updated_at)
       VALUES ('负金额', ${base.orgId}, ${base.accountId}, -1, 5, 'website', '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity (title, organization_unit_id, owner_account_id, win_probability, source, created_at, updated_at)
       VALUES ('非法来源', ${base.orgId}, ${base.accountId}, 5, 'magic', '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity (title, organization_unit_id, owner_account_id, status, win_probability, source, created_at, updated_at)
       VALUES ('非法状态', ${base.orgId}, ${base.accountId}, 'finished', 5, 'website', '${NOW}', '${NOW}')`,
    );

    // slice-06: any stage is allowed without a procurement need (guard removed by design).
    await env.DB
      .prepare(
        `INSERT INTO opportunity (title, organization_unit_id, owner_account_id, status, stage, win_probability, source, created_at, updated_at)
         VALUES ('无需求进阶段', ${base.orgId}, ${base.accountId}, 'open', 'budget_confirmed', 45, 'website', '${NOW}', '${NOW}')`,
      )
      .run();
  });

  it('rejects bad opportunity product and stakeholder rows', async () => {
    const base = await ensureBaseRows();
    await env.DB.prepare(
      `INSERT INTO opportunity (title, organization_unit_id, owner_account_id, win_probability, source, created_at, updated_at)
       VALUES ('产品约束商机', ${base.orgId}, ${base.accountId}, 5, 'website', '${NOW}', '${NOW}')`,
    ).run();
    const oppIdRow = await env.DB
      .prepare(`SELECT id FROM opportunity WHERE title = '产品约束商机'`)
      .first<{ id: number }>();
    const oppId = oppIdRow?.id ?? 0;
    expect(oppId).toBeGreaterThan(0);

    await rejected(
      `INSERT INTO opportunity_product (opportunity_id, product_id, quantity, estimated_unit_price_cents, created_at, updated_at)
       VALUES (${oppId}, ${base.productId}, 0, 100, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity_product (opportunity_id, product_id, quantity, estimated_unit_price_cents, created_at, updated_at)
       VALUES (${oppId}, ${base.productId}, 1, -100, '${NOW}', '${NOW}')`,
    );
    await env.DB.prepare(
      `INSERT INTO opportunity_product (opportunity_id, product_id, quantity, estimated_unit_price_cents, created_at, updated_at)
       VALUES (${oppId}, ${base.productId}, 1, 100, '${NOW}', '${NOW}')`,
    ).run();
    // duplicate (opportunity, product)
    await rejected(
      `INSERT INTO opportunity_product (opportunity_id, product_id, quantity, estimated_unit_price_cents, created_at, updated_at)
       VALUES (${oppId}, ${base.productId}, 2, 200, '${NOW}', '${NOW}')`,
    );

    await rejected(
      `INSERT INTO opportunity_stakeholder (opportunity_id, contact_id, role, influence_level, attitude, created_at, updated_at)
       VALUES (${oppId}, ${base.contactId}, 'wizard', 'low', 'neutral', '${NOW}', '${NOW}')`,
    );
    await env.DB.prepare(
      `INSERT INTO opportunity_stakeholder (opportunity_id, contact_id, role, influence_level, attitude, created_at, updated_at)
       VALUES (${oppId}, ${base.contactId}, 'user', 'low', 'neutral', '${NOW}', '${NOW}')`,
    ).run();
    // duplicate composite PK
    await rejected(
      `INSERT INTO opportunity_stakeholder (opportunity_id, contact_id, role, influence_level, attitude, created_at, updated_at)
       VALUES (${oppId}, ${base.contactId}, 'user', 'high', 'supportive', '${NOW}', '${NOW}')`,
    );
  });

  it('rejects invalid competitor and stage-history rows', async () => {
    const base = await ensureBaseRows();
    const oppIdRow = await env.DB
      .prepare(`SELECT id FROM opportunity WHERE title = '产品约束商机'`)
      .first<{ id: number }>();
    const oppId = oppIdRow?.id ?? 0;

    await rejected(
      `INSERT INTO opportunity_competitor (opportunity_id, competitor_name, status, created_at, updated_at)
       VALUES (${oppId}, '竞对', 'banned', '${NOW}', '${NOW}')`,
    );

    await rejected(
      `INSERT INTO opportunity_stage_history (opportunity_id, from_stage, to_stage, changed_by_account_id, changed_at)
       VALUES (${oppId}, 'lead', 'superstage', ${base.accountId}, '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity_stage_history (opportunity_id, from_stage, to_stage, changed_by_account_id, changed_at)
       VALUES (${oppId}, 'ancient', 'lead', ${base.accountId}, '${NOW}')`,
    );
  });

  it('enforces activity type/meaningful and task state machine constraints', async () => {
    const base = await ensureBaseRows();
    // invalid activity type
    await rejected(
      `INSERT INTO activity (type, occurred_at, subject, content, is_meaningful_progress, created_by_account_id, created_at, updated_at)
       VALUES ('bad_type', '${NOW}', '类型', '正文', 0, ${base.accountId}, '${NOW}', '${NOW}')`,
    );
    // invalid task priority / completed_at semantics
    await rejected(
      `INSERT INTO task (title, assignee_account_id, due_at, priority, status, completed_at, opportunity_id, created_by_account_id, created_at, updated_at)
       VALUES ('completed缺时间戳', ${base.accountId}, '${NOW}', 'normal', 'completed', NULL, NULL, ${base.accountId}, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO task (title, assignee_account_id, due_at, priority, status, completed_at, opportunity_id, created_by_account_id, created_at, updated_at)
       VALUES ('pending带完成时间', ${base.accountId}, '${NOW}', 'normal', 'pending', '${NOW}', NULL, ${base.accountId}, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO task (title, assignee_account_id, due_at, priority, opportunity_id, created_by_account_id, created_at, updated_at)
       VALUES ('非法优先级', ${base.accountId}, '${NOW}', 'asap', 1, ${base.accountId}, '${NOW}', '${NOW}')`,
    );
  });

  it('keeps unified tables populated and foreign keys clean', async () => {
    const base = await ensureBaseRows();
    const oppRow = await env.DB
      .prepare("SELECT id FROM opportunity WHERE title = '产品约束商机'")
      .first<{ id: number }>();
    const oppId = oppRow?.id ?? 0;
    expect(oppId).toBeGreaterThan(0);

    await env.DB
      .prepare(
        `INSERT INTO activity (type, occurred_at, opportunity_id, subject, content, is_meaningful_progress, created_by_account_id, created_at, updated_at)
         VALUES ('phone', '${NOW}', ${oppId}, '有效跟进', '正文', 1, ${base.accountId}, '${NOW}', '${NOW}')`,
      )
      .run();
    await env.DB
      .prepare(
        `INSERT INTO task (title, assignee_account_id, due_at, priority, status, completed_at, opportunity_id, created_by_account_id, created_at, updated_at)
         VALUES ('有效待办', ${base.accountId}, '${NOW}', 'normal', 'completed', '${NOW}', ${oppId}, ${base.accountId}, '${NOW}', '${NOW}')`,
      )
      .run();

    for (const table of ['opportunity', 'activity', 'task']) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first<{
        count: number;
      }>();
      expect(row?.count ?? -1, table).toBeGreaterThan(0);
    }
    const fk = await env.DB.prepare('PRAGMA foreign_key_check').all();
    expect(fk.results).toEqual([]);
  });
});
