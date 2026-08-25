import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const NOW = '2026-08-24T03:00:00.000Z';

/**
 * Local scaled-down proxy for the 2E04 performance target (Preview P95 < 800ms).
 * Generates synthetic rows in bulk, then measures the dominant list queries.
 * Preview measurement remains an external pending item.
 */
describe('slice-02 synthetic scale smoke (2E04 local proxy)', () => {
  it('seeds synthetic opportunities/activities/tasks and serves key lists well under budget', async () => {
    const db = env.DB;
    const seedStarted = Date.now();
    const statements: D1PreparedStatement[] = [];
    const OPPORTUNITIES = 400;
    const ACTIVITIES = 5000;
    const TASKS = 2000;

    // Synthetic opportunity parents (org/account 1 exist in other fixtures of this
    // file's isolated storage? No — this file seeds its own minimal parents first).
    const parentAccount = await db
      .prepare(
        `INSERT INTO account (
           username, username_normalized, password_algorithm, password_iterations,
           password_salt, password_hash, display_name, is_admin, is_active,
           must_change_password, password_changed_at, row_version, created_at, updated_at
         ) VALUES ('perf-root', 'perf-root', 'pbkdf2-sha256', 1000, 's', 'h', '性能测试', 0, 1, 0, '${NOW}', 1, '${NOW}', '${NOW}')`,
      )
      .run()
      .then((result) => Number(result.meta.last_row_id));
    const parentOrg = await db
      .prepare(
        `INSERT INTO organization_unit (
           type, name, normalized_name, importance, is_internal,
           row_version, created_at, updated_at
         ) VALUES ('university', '性能测试大学', '性能测试大学', 'normal', 0, 1, '${NOW}', '${NOW}')`,
      )
      .run()
      .then((result) => Number(result.meta.last_row_id));

    const oppRows: string[] = [];
    for (let i = 0; i < OPPORTUNITIES; i += 1) {
      oppRows.push(`('opp-${i}', NULL, ${parentOrg}, ${parentAccount}, 'open', 'lead', 100000, 5, 'outbound', '${NOW}', '${NOW}')`);
    }
    const oppInsert = await db
      .prepare(
        `INSERT INTO opportunity (
           title, previous_opportunity_id, organization_unit_id, owner_account_id, status, stage,
           amount_cents, win_probability, source, created_at, updated_at
         ) VALUES ${oppRows.join(',')}`,
      )
      .run();
    const firstOppId = Number(oppInsert.meta.last_row_id) - OPPORTUNITIES + 1;

    for (let batch = 0; batch < ACTIVITIES / 100; batch += 1) {
      const values: string[] = [];
      for (let i = 0; i < 100; i += 1) {
        const oppId = firstOppId + ((batch * 100 + i) % OPPORTUNITIES);
        values.push(
          `('note', '${NOW}', NULL, NULL, NULL, NULL, ${oppId}, 'synthetic-${batch}-${i}', 'bulk', NULL, 0, ${parentAccount}, '${NOW}', '${NOW}')`,
        );
      }
      statements.push(
        db.prepare(
          `INSERT INTO activity (
             type, occurred_at, organization_unit_id, contact_id, research_project_id,
             procurement_need_id, opportunity_id, subject, content, outcome,
             is_meaningful_progress, created_by_account_id, created_at, updated_at
           ) VALUES ${values.join(',')}`,
        ),
      );
    }
    for (let batch = 0; batch < TASKS / 100; batch += 1) {
      const values: string[] = [];
      for (let i = 0; i < 100; i += 1) {
        const oppId = firstOppId + ((batch * 100 + i) % OPPORTUNITIES);
        values.push(
          `('synthetic task ${batch}-${i}', ${parentAccount}, '${NOW}', 'normal', 'pending', NULL, NULL, NULL, NULL, ${oppId}, NULL, ${parentAccount}, '${NOW}', '${NOW}')`,
        );
      }
      statements.push(
        db.prepare(
          `INSERT INTO task (
             title, assignee_account_id, due_at, priority, status, completed_at,
             organization_unit_id, contact_id, procurement_need_id, opportunity_id,
             source_activity_id, created_by_account_id, created_at, updated_at
           ) VALUES ${values.join(',')}`,
        ),
      );
    }
    const activityStatements = statements.splice(0);
    for (let i = 0; i < activityStatements.length; i += 10) {
      await db.batch(activityStatements.slice(i, i + 10));
    }
    const seedMs = Date.now() - seedStarted;

    async function timed(sql: string): Promise<number> {
      const started = Date.now();
      const result = await db.prepare(sql).all();
      expect(result.results.length).toBeGreaterThan(0);
      return Date.now() - started;
    }

    const pipelineMs = await timed(
      "SELECT o.* FROM opportunity o WHERE o.status='open' AND o.archived_at IS NULL AND o.stage='lead' ORDER BY o.expected_close_date ASC, o.id ASC LIMIT 10",
    );
    const activitiesMs = await timed(
      `SELECT a.* FROM activity a WHERE a.opportunity_id = ${firstOppId + 1} AND a.archived_at IS NULL ORDER BY a.occurred_at DESC, a.id DESC LIMIT 20`,
    );
    const tasksMs = await timed(
      `SELECT t.* FROM task t WHERE t.assignee_account_id = ${parentAccount} AND t.status='pending' AND t.archived_at IS NULL ORDER BY t.due_at LIMIT 20`,
    );
    const timelineActivitiesMs = await timed(
      `SELECT occurred_at FROM activity WHERE opportunity_id = ${firstOppId + 2} AND archived_at IS NULL ORDER BY occurred_at DESC LIMIT 30`,
    );

    expect(pipelineMs).toBeLessThan(800);
    expect(activitiesMs).toBeLessThan(800);
    expect(tasksMs).toBeLessThan(800);
    expect(timelineActivitiesMs).toBeLessThan(800);
    console.log(
      JSON.stringify({
        slice: '2E04-local-proxy',
        seeded: { opportunities: OPPORTUNITIES, activities: ACTIVITIES, tasks: TASKS },
        seedMs,
        pipelineMs,
        activitiesMs,
        tasksMs,
        timelineActivitiesMs,
      }),
    );
  });
});
