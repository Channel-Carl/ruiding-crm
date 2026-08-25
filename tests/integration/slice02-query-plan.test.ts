import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

interface PlanRow {
  detail: string;
}

async function plan(sql: string): Promise<string[]> {
  const rows = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).all<PlanRow>();
  return rows.results.map((row) => row.detail);
}

describe('slice-02 key query plans (2E03)', () => {
  it('projects by organization uses idx_project_org_active', async () => {
    const details = await plan(
      'SELECT p.* FROM research_project p WHERE p.organization_unit_id = 1 AND p.status = "active" AND p.archived_at IS NULL',
    );
    expect(details.join(' ')).toContain('idx_project_org_active');
  });

  it('needs by budget and purchase date uses idx_need_budget_purchase', async () => {
    const details = await plan(
      'SELECT n.* FROM procurement_need n WHERE n.budget_status = "approved" AND n.expected_purchase_date >= "2026-01-01" AND n.archived_at IS NULL',
    );
    expect(details.join(' ')).toContain('idx_need_budget_purchase');
  });

  it('pipeline stage scan uses idx_opp_pipeline', async () => {
    const details = await plan(
      "SELECT o.* FROM opportunity o WHERE o.status = 'open' AND o.archived_at IS NULL AND o.stage = 'lead' ORDER BY o.expected_close_date ASC, o.id ASC LIMIT 10",
    );
    expect(details.join(' ')).toContain('idx_opp_pipeline');
  });

  it('stale open opportunities use the partial idx_opp_stale', async () => {
    const details = await plan(
      "SELECT o.id FROM opportunity o WHERE o.archived_at IS NULL AND o.status = 'open' AND o.owner_account_id = 1 AND o.stage = 'lead' ORDER BY o.last_meaningful_activity_at",
    );
    expect(details.join(' ')).toContain('idx_opp_stale');
  });

  it('activities by opportunity use idx_activity_opportunity without table scan', async () => {
    const details = await plan(
      'SELECT a.* FROM activity a WHERE a.opportunity_id = 1 AND a.archived_at IS NULL ORDER BY a.occurred_at DESC, a.id DESC LIMIT 50',
    );
    expect(details.join(' ')).toContain('idx_activity_opportunity');
  });

  it('open tasks per assignee use the partial idx_task_assignee_open', async () => {
    const details = await plan(
      "SELECT t.* FROM task t WHERE t.assignee_account_id = 1 AND t.status = 'pending' AND t.archived_at IS NULL ORDER BY t.due_at LIMIT 20",
    );
    expect(details.join(' ')).toContain('idx_task_assignee_open');
  });

  it('stage history lookup uses idx_opp_stage_history', async () => {
    const details = await plan(
      'SELECT * FROM opportunity_stage_history WHERE opportunity_id = 1 ORDER BY changed_at DESC, id DESC',
    );
    expect(details.join(' ')).toContain('idx_opp_stage_history');
  });
});
