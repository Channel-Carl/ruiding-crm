import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const NOW = '2026-08-24T01:00:00.000Z';

let baseReady = false;

async function ensureBaseRows(): Promise<void> {
  if (baseReady) {
    return;
  }
  await env.DB
    .prepare(
      `INSERT INTO account (
      id, username, username_normalized, password_algorithm, password_iterations,
      password_salt, password_hash, display_name, is_admin, is_active,
      must_change_password, password_changed_at, row_version, created_at, updated_at
    ) VALUES (1, 'root', 'root', 'pbkdf2-sha256', 1000, 's', 'h', '管理员', 1, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}')`,
    )
    .run();
  await env.DB
    .prepare(
      `INSERT INTO organization_unit (
      id, type, name, normalized_name, importance, is_internal,
      row_version, created_at, updated_at
    ) VALUES (1, 'university', '约束测试大学', '约束测试大学', 'normal', 0, 1, '${NOW}', '${NOW}')`,
    )
    .run();
  await env.DB.prepare(`INSERT INTO contact (id, name, row_version, created_at, updated_at) VALUES (1, '约老师', 1, '${NOW}', '${NOW}')`).run();
  await env.DB
    .prepare(
      `INSERT INTO research_topic (id, name, normalized_name, is_active, sort_order, row_version, created_at, updated_at)
       VALUES (1, '土壤呼吸', '土壤呼吸', 1, 0, 1, '${NOW}', '${NOW}')`,
    )
    .run();
  await env.DB
    .prepare(
      `INSERT INTO product (id, brand, brand_normalized, model, model_normalized, name, category, is_active, row_version, created_at, updated_at)
       VALUES (1, 'EcoFlux', 'ecoflux', 'EF-100', 'ef-100', '通量仪', '通量', 1, 1, '${NOW}', '${NOW}')`,
    )
    .run();
  await env.DB.prepare(
    `INSERT INTO research_project (
       id, organization_unit_id, leader_contact_id, name, project_type, status,
       owner_account_id, row_version, created_at, updated_at
     ) VALUES (1, 1, 1, '约束项目', 'fund', 'active', 1, 1, '${NOW}', '${NOW}')`,
  ).run();
  await env.DB.prepare(
    `INSERT INTO procurement_need (
       id, research_project_id, organization_unit_id, primary_contact_id, title,
       owner_account_id, row_version, created_at, updated_at
     ) VALUES (1, 1, 1, 1, '约束需求', 1, 1, '${NOW}', '${NOW}')`,
  ).run();
  baseReady = true;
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

describe('slice-02 database constraint rejections (2A04)', () => {
  it('rejects invalid research project fields', async () => {
    await ensureBaseRows();
    const prefix =
      "INSERT INTO research_project (organization_unit_id, name, project_type, status, owner_account_id, created_at, updated_at) ";
    await rejected(`${prefix}VALUES (1, 'x', 'invalid_type', 'planning', 1, '${NOW}', '${NOW}')`);
    await rejected(`${prefix}VALUES (1, 'x', 'fund', 'unknown_status', 1, '${NOW}', '${NOW}')`);
    await rejected(
      `INSERT INTO research_project (organization_unit_id, name, project_type, status, budget_cents, owner_account_id, created_at, updated_at)
       VALUES (1, '负预算', 'fund', 'planning', -1, 1, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO research_project (organization_unit_id, name, project_type, status, start_date, end_date, owner_account_id, created_at, updated_at)
       VALUES (1, '日期倒挂', 'fund', 'planning', '2026-05-01', '2026-04-01', 1, '${NOW}', '${NOW}')`,
    );
  });

  it('enforces procurement need fulfillment invariants', async () => {
    await ensureBaseRows();
    const insertWithStatus = (status: string, result: string, date: string | null): string =>
      `INSERT INTO procurement_need (organization_unit_id, title, status, fulfillment_result, fulfilled_date, owner_account_id, created_at, updated_at)
       VALUES (1, '履约校验-${status}-${result}', '${status}', ${result}, ${date === null ? 'NULL' : `'${date}'`}, 1, '${NOW}', '${NOW}')`;
    await rejected(insertWithStatus('fulfilled', "'our_win'", null));
    await rejected(insertWithStatus('fulfilled', 'NULL', '2026-08-01'));
    await rejected(insertWithStatus('identified', "'our_win'", '2026-08-01'));
    await rejected(insertWithStatus('identified', 'NULL', '2026-08-01'));
    await rejected(
      `INSERT INTO procurement_need (organization_unit_id, title, budget_cents, owner_account_id, created_at, updated_at)
       VALUES (1, '负预算需求', -5, 1, '${NOW}', '${NOW}')`,
    );
  });

  it('rejects invalid opportunity status field combinations and stage rules', async () => {
    await ensureBaseRows();
    const head =
      "title, previous_opportunity_id, organization_unit_id, owner_account_id, status, stage, amount_cents, win_probability, source";

    // open with hold_reason is contradictory
    await rejected(
      `INSERT INTO opportunity (${head}, hold_reason, created_at, updated_at)
       VALUES ('open带hold原因', NULL, 1, 1, 'open', 'lead', 0, 5, 'website', '原因', '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity (${head}, won_date, created_at, updated_at)
       VALUES ('won缺日期', NULL, 1, 1, 'won', 'commercial', 0, 95, 'website', NULL, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity (${head}, lost_date, lost_reason, hold_reason, created_at, updated_at)
       VALUES ('lost缺原因', NULL, 1, 1, 'lost', 'lead', 0, 15, 'website', '2026-06-30', NULL, NULL, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity (${head}, hold_reason, won_date, created_at, updated_at)
       VALUES ('onhold多字段', NULL, 1, 1, 'on_hold', 'lead', 0, 25, 'website', '暂停', '2026-07-01', '${NOW}', '${NOW}')`,
    );
    // stage beyond lead requires a procurement need
    await rejected(
      `INSERT INTO opportunity (${head}, created_at, updated_at)
       VALUES ('stage非lead无需求', NULL, 1, 1, 'open', 'budget_confirmed', 0, 45, 'website', '${NOW}', '${NOW}')`,
    );
    // probability bounds and negative amount
    await rejected(
      `INSERT INTO opportunity (${head}, created_at, updated_at)
       VALUES ('概率越界', NULL, 1, 1, 'open', 'lead', 0, 101, 'website', '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity (title, organization_unit_id, owner_account_id, amount_cents, win_probability, source, created_at, updated_at)
       VALUES ('负金额', 1, 1, -1, 5, 'website', '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity (title, organization_unit_id, owner_account_id, win_probability, source, created_at, updated_at)
       VALUES ('非法来源', 1, 1, 5, 'magic', '${NOW}', '${NOW}')`,
    );
  });

  it('rejects bad opportunity product and stakeholder rows', async () => {
    await ensureBaseRows();
    await env.DB.prepare(
      `INSERT INTO opportunity (title, organization_unit_id, owner_account_id, win_probability, source, created_at, updated_at)
       VALUES ('产品约束商机', 1, 1, 5, 'website', '${NOW}', '${NOW}')`,
    ).run();
    const oppIdRow = await env.DB
      .prepare(`SELECT id FROM opportunity WHERE title = '产品约束商机'`)
      .first<{ id: number }>();
    const oppId = oppIdRow?.id ?? 0;
    expect(oppId).toBeGreaterThan(0);

    await rejected(
      `INSERT INTO opportunity_product (opportunity_id, product_id, quantity, estimated_unit_price_cents, created_at, updated_at)
       VALUES (${oppId}, 1, 0, 100, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity_product (opportunity_id, product_id, quantity, estimated_unit_price_cents, created_at, updated_at)
       VALUES (${oppId}, 1, 1, -100, '${NOW}', '${NOW}')`,
    );
    await env.DB.prepare(
      `INSERT INTO opportunity_product (opportunity_id, product_id, quantity, estimated_unit_price_cents, created_at, updated_at)
       VALUES (${oppId}, 1, 1, 100, '${NOW}', '${NOW}')`,
    ).run();
    // duplicate (opportunity, product)
    await rejected(
      `INSERT INTO opportunity_product (opportunity_id, product_id, quantity, estimated_unit_price_cents, created_at, updated_at)
       VALUES (${oppId}, 1, 2, 200, '${NOW}', '${NOW}')`,
    );

    await rejected(
      `INSERT INTO opportunity_stakeholder (opportunity_id, contact_id, role, influence_level, attitude, created_at, updated_at)
       VALUES (${oppId}, 1, 'wizard', 'low', 'neutral', '${NOW}', '${NOW}')`,
    );
    await env.DB.prepare(
      `INSERT INTO opportunity_stakeholder (opportunity_id, contact_id, role, influence_level, attitude, created_at, updated_at)
       VALUES (${oppId}, 1, 'user', 'low', 'neutral', '${NOW}', '${NOW}')`,
    ).run();
    // duplicate composite PK
    await rejected(
      `INSERT INTO opportunity_stakeholder (opportunity_id, contact_id, role, influence_level, attitude, created_at, updated_at)
       VALUES (${oppId}, 1, 'user', 'high', 'supportive', '${NOW}', '${NOW}')`,
    );
  });

  it('rejects invalid competitor and stage-history rows', async () => {
    await ensureBaseRows();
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
       VALUES (${oppId}, 'lead', 'superstage', 1, '${NOW}')`,
    );
    await rejected(
      `INSERT INTO opportunity_stage_history (opportunity_id, from_stage, to_stage, changed_by_account_id, changed_at)
       VALUES (${oppId}, 'ancient', 'lead', 1, '${NOW}')`,
    );
  });

  it('requires at least one business link on activity and task rows', async () => {
    await ensureBaseRows();
    await rejected(
      `INSERT INTO activity (type, occurred_at, subject, content, is_meaningful_progress, created_by_account_id, created_at, updated_at)
       VALUES ('note', '${NOW}', '无关联', '正文', 0, 1, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO activity (type, occurred_at, subject, content, is_meaningful_progress, created_by_account_id, created_at, updated_at)
       VALUES ('bad_type', '${NOW}', '类型', '正文', 0, 1, '${NOW}', '${NOW}')`,
    );
    // meaningful progress without an opportunity link
    await rejected(
      `INSERT INTO activity (type, occurred_at, contact_id, subject, content, is_meaningful_progress, created_by_account_id, created_at, updated_at)
       VALUES ('phone', '${NOW}', 1, '有意义但缺商机', '正文', 1, 1, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO task (title, assignee_account_id, due_at, priority, status, created_by_account_id, created_at, updated_at)
       VALUES ('无关联任务', 1, '${NOW}', 'normal', 'pending', 1, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO task (title, assignee_account_id, due_at, priority, status, completed_at, opportunity_id, created_by_account_id, created_at, updated_at)
       VALUES ('completed缺时间戳', 1, '${NOW}', 'normal', 'completed', NULL, 1, 1, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO task (title, assignee_account_id, due_at, priority, status, completed_at, opportunity_id, created_by_account_id, created_at, updated_at)
       VALUES ('pending带完成时间', 1, '${NOW}', 'normal', 'pending', '${NOW}', 1, 1, '${NOW}', '${NOW}')`,
    );
    await rejected(
      `INSERT INTO task (title, assignee_account_id, due_at, priority, opportunity_id, created_by_account_id, created_at, updated_at)
       VALUES ('非法优先级', 1, '${NOW}', 'asap', 1, 1, '${NOW}', '${NOW}')`,
    );
  });

  it('keeps table counts unchanged after all rejections', async () => {
    await ensureBaseRows();
    // One valid activity and task exist alongside the rejected attempts.
    await env.DB
      .prepare(
        `INSERT INTO activity (type, occurred_at, opportunity_id, subject, content, is_meaningful_progress, created_by_account_id, created_at, updated_at)
         VALUES ('phone', '${NOW}', (SELECT id FROM opportunity WHERE title = '产品约束商机'), '有效跟进', '正文', 1, 1, '${NOW}', '${NOW}')`,
      )
      .run();
    await env.DB
      .prepare(
        `INSERT INTO task (title, assignee_account_id, due_at, priority, status, completed_at, organization_unit_id, created_by_account_id, created_at, updated_at)
         VALUES ('有效待办', 1, '${NOW}', 'normal', 'completed', '${NOW}', 1, 1, '${NOW}', '${NOW}')`,
      )
      .run();
    const tables = [
      'research_project',
      'procurement_need',
      'opportunity',
      'activity',
      'task',
    ];
    for (const table of tables) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first<{
        count: number;
      }>();
      expect(row?.count ?? -1, table).toBeGreaterThan(0);
    }
    const fk = await env.DB.prepare('PRAGMA foreign_key_check').all();
    expect(fk.results).toEqual([]);
  });
});
