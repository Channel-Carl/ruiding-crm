import type { TimelineRootType } from '@ruiding/shared';
import {
  LINK_COLUMN,
  moduleOfLinks,
  type RawEvent,
} from './timeline-shared';

/** Collects bounded event batches per root type; every query is LIMIT-capped. */
export class TimelineEventCollector {
  constructor(private readonly db: D1Database) {}

  async activities(rootType: TimelineRootType, rootId: number): Promise<RawEvent[]> {
    const rows = await this.db
      .prepare(
        `SELECT * FROM activity WHERE ${LINK_COLUMN[rootType]} = ? AND archived_at IS NULL
         ORDER BY occurred_at DESC, id DESC LIMIT 200`,
      )
      .bind(rootId)
      .all<{
        id: number;
        occurred_at: string;
        subject: string;
        outcome: string | null;
        opportunity_id: number | null;
        research_project_id: number | null;
        procurement_need_id: number | null;
        created_by_account_id: number;
      }>();
    return rows.results.map((row) => ({
      sourceType: 'activity',
      sourceId: row.id,
      occurredAt: row.occurred_at,
      eventType: 'activity' as const,
      module: moduleOfLinks(row),
      title: row.subject,
      summary: row.outcome,
      actorAccountId: row.created_by_account_id,
    }));
  }

  async tasks(rootType: TimelineRootType, rootId: number): Promise<RawEvent[]> {
    if (rootType === 'research_project') {
      // Tasks have no direct project link in the physical model.
      return [];
    }
    const rows = await this.db
      .prepare(
        `SELECT * FROM task WHERE ${LINK_COLUMN[rootType]} = ? AND archived_at IS NULL
         ORDER BY created_at DESC, id DESC LIMIT 200`,
      )
      .bind(rootId)
      .all<{
        id: number;
        title: string;
        status: string;
        created_at: string;
        updated_at: string;
        completed_at: string | null;
        opportunity_id: number | null;
        procurement_need_id: number | null;
        assignee_account_id: number;
      }>();
    const events: RawEvent[] = [];
    for (const row of rows.results) {
      const linked = {
        opportunity_id: row.opportunity_id,
        research_project_id: null,
        procurement_need_id: row.procurement_need_id,
      };
      const base = {
        sourceType: 'task',
        sourceId: row.id,
        actorAccountId: row.assignee_account_id,
        module:
          moduleOfLinks(linked) === 'customer_map' ? ('work' as const) : moduleOfLinks(linked),
      };
      const label = row.title;
      events.push({
        ...base,
        occurredAt: row.created_at,
        eventType: 'task_created' as const,
        title: `task.created ${label}`,
        summary: null,
      });
      if (row.status === 'completed' && row.completed_at) {
        events.push({
          ...base,
          occurredAt: row.completed_at,
          eventType: 'task_completed' as const,
          title: `task.completed ${label}`,
          summary: null,
        });
      } else if (row.status === 'cancelled') {
        events.push({
          ...base,
          occurredAt: row.updated_at,
          eventType: 'task_cancelled' as const,
          title: `task.cancelled ${label}`,
          summary: null,
        });
      }
    }
    return events;
  }

  /** Stage history for opportunities reachable from the root (bounded). */
  async opportunityStages(rootType: TimelineRootType, rootId: number): Promise<RawEvent[]> {
    let oppIds: number[] = [];
    if (rootType === 'opportunity') {
      oppIds = [rootId];
    } else if (rootType === 'organization_unit') {
      const rows = await this.db
        .prepare('SELECT id FROM opportunity WHERE organization_unit_id = ? LIMIT 200')
        .bind(rootId)
        .all<{ id: number }>();
      oppIds = rows.results.map((row) => row.id);
    } else if (rootType === 'procurement_need') {
      const rows = await this.db
        .prepare('SELECT id FROM opportunity WHERE procurement_need_id = ? LIMIT 200')
        .bind(rootId)
        .all<{ id: number }>();
      oppIds = rows.results.map((row) => row.id);
    }
    if (oppIds.length === 0) {
      return [];
    }
    const placeholders = oppIds.map(() => '?').join(',');
    const rows = await this.db
      .prepare(
        `SELECT * FROM opportunity_stage_history
         WHERE opportunity_id IN (${placeholders})
         ORDER BY changed_at DESC, id DESC LIMIT 400`,
      )
      .bind(...oppIds)
      .all<{
        id: number;
        from_stage: string | null;
        to_stage: string;
        changed_by_account_id: number;
        changed_at: string;
      }>();
    return rows.results.map((row) => ({
      sourceType: 'opportunity_stage',
      sourceId: row.id,
      occurredAt: row.changed_at,
      eventType: (row.from_stage === null ? 'opportunity_created' : 'opportunity_stage') as RawEvent['eventType'],
      module: 'opportunity' as const,
      title: row.from_stage === null ? 'opp.created' : `stage ${row.from_stage} -> ${row.to_stage}`,
      summary: null,
      actorAccountId: row.changed_by_account_id,
    }));
  }

  /** Status events for projects and needs read from the append-only audit log. */
  async projectNeedAudits(
    rootType: TimelineRootType,
    rootId: number,
  ): Promise<RawEvent[]> {
    if (rootType !== 'research_project' && rootType !== 'procurement_need') {
      return [];
    }
    const actions =
      rootType === 'research_project'
        ? ['status', 'archive', 'restore']
        : ['fulfill', 'cancel', 'reopen'];
    const actionFilter = actions.map((action) => `'${rootType}.${action}'`).join(',');
    const rows = await this.db
      .prepare(
        `SELECT id, action, entity_id, after_json, account_id, created_at FROM audit_log
         WHERE entity_type = ? AND entity_id = ? AND action IN (${actionFilter})
         ORDER BY created_at DESC, id DESC LIMIT 200`,
      )
      .bind(rootType, rootId)
      .all<{
        id: number;
        action: string;
        after_json: string | null;
        account_id: number | null;
        created_at: string;
      }>();
    const map: Record<string, RawEvent['eventType']> = {
      [`${rootType}.status`]: rootType === 'research_project' ? 'project_status' : 'need_cancelled',
      [`${rootType}.archive`]: rootType === 'research_project' ? 'project_status' : 'need_cancelled',
      [`${rootType}.restore`]: rootType === 'research_project' ? 'project_status' : 'need_cancelled',
      [`${rootType}.fulfill`]: 'need_fulfilled',
      [`${rootType}.cancel`]: 'need_cancelled',
      [`${rootType}.reopen`]: 'need_cancelled',
    };
    return rows.results.map((row) => ({
      sourceType: rootType,
      sourceId: row.id,
      occurredAt: row.created_at,
      eventType: map[row.action] ?? 'project_status',
      module: 'research' as const,
      title: row.action,
      summary: row.after_json && row.after_json.length < 300 ? row.after_json : null,
      actorAccountId: row.account_id,
    }));
  }

  /** Creation events for projects/needs/orgs from the source tables. */
  async creations(rootType: TimelineRootType, rootId: number): Promise<RawEvent[]> {
    if (rootType === 'research_project') {
      const row = await this.db
        .prepare('SELECT id, name, owner_account_id, created_at FROM research_project WHERE id = ?')
        .bind(rootId)
        .first<{ id: number; name: string; owner_account_id: number; created_at: string }>();
      return row
        ? [
            {
              sourceType: 'research_project',
              sourceId: row.id,
              occurredAt: row.created_at,
              eventType: 'project_created' as const,
              module: 'research' as const,
              title: `project.created ${row.name}`,
              summary: null,
              actorAccountId: row.owner_account_id,
            },
          ]
        : [];
    }
    if (rootType === 'procurement_need') {
      const row = await this.db
        .prepare('SELECT id, title, owner_account_id, created_at FROM procurement_need WHERE id = ?')
        .bind(rootId)
        .first<{ id: number; title: string; owner_account_id: number; created_at: string }>();
      return row
        ? [
            {
              sourceType: 'procurement_need',
              sourceId: row.id,
              occurredAt: row.created_at,
              eventType: 'need_created' as const,
              module: 'research' as const,
              title: `need.created ${row.title}`,
              summary: null,
              actorAccountId: row.owner_account_id,
            },
          ]
        : [];
    }
    void this.db;
    return [];
  }
}
