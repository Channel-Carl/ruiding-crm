import type { TimelineRootType } from '@ruiding/shared';
import {
  ACTIVITY_LINK_COLUMN,
  assetHistoryEventType,
  contractAuditEventType,
  moduleOfLinks,
  orgIdFilter,
  serviceAuditEventType,
  TASK_LINK_COLUMN,
  type CollectorContext,
  type RawEvent,
} from './timeline-shared';

/** Collects bounded event batches per root type; every query is LIMIT-capped. */
export class TimelineEventCollector {
  constructor(private readonly db: D1Database) {}

  async activities(
    rootType: TimelineRootType,
    rootId: number,
    ctx?: CollectorContext,
  ): Promise<RawEvent[]> {
    const column = ACTIVITY_LINK_COLUMN[rootType];
    if (!column) return [];
    let sql = `SELECT * FROM activity WHERE archived_at IS NULL`;
    const binds: number[] = [];
    if (rootType === 'organization_unit') {
      const filter = orgIdFilter(ctx?.orgIds, rootId);
      sql += ` AND organization_unit_id ${filter.clause}`;
      binds.push(...filter.binds);
    } else {
      sql += ` AND ${column} = ?`;
      binds.push(rootId);
    }
    sql += ` ORDER BY occurred_at DESC, id DESC LIMIT 200`;
    const rows = await this.db
      .prepare(sql)
      .bind(...binds)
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

  async tasks(rootType: TimelineRootType, rootId: number, ctx?: CollectorContext): Promise<RawEvent[]> {
    if (rootType === 'research_project') {
      // Tasks have no direct project link in the physical model.
      return [];
    }
    const column = TASK_LINK_COLUMN[rootType];
    if (!column) return [];
    let sql = `SELECT * FROM task WHERE archived_at IS NULL`;
    const binds: number[] = [];
    if (rootType === 'organization_unit') {
      const filter = orgIdFilter(ctx?.orgIds, rootId);
      sql += ` AND organization_unit_id ${filter.clause}`;
      binds.push(...filter.binds);
    } else {
      sql += ` AND ${column} = ?`;
      binds.push(rootId);
    }
    sql += ` ORDER BY created_at DESC, id DESC LIMIT 200`;
    const rows = await this.db
      .prepare(sql)
      .bind(...binds)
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
  async opportunityStages(
    rootType: TimelineRootType,
    rootId: number,
    ctx?: CollectorContext,
  ): Promise<RawEvent[]> {
    let oppIds: number[] = [];
    if (rootType === 'opportunity') {
      oppIds = [rootId];
    } else if (rootType === 'organization_unit') {
      const filter = orgIdFilter(ctx?.orgIds, rootId);
      const rows = await this.db
        .prepare(`SELECT id FROM opportunity WHERE organization_unit_id ${filter.clause} LIMIT 200`)
        .bind(...filter.binds)
        .all<{ id: number }>();
      oppIds = rows.results.map((row) => row.id);
    } else if (rootType === 'procurement_need') {
      const rows = await this.db
        .prepare('SELECT id FROM opportunity WHERE procurement_need_id = ? LIMIT 200')
        .bind(rootId)
        .all<{ id: number }>();
      oppIds = rows.results.map((row) => row.id);
    } else if (rootType === 'contact') {
      const rows = await this.db
        .prepare(
          `SELECT DISTINCT opportunity_id AS id FROM opportunity_stakeholder
           WHERE contact_id = ? LIMIT 200`,
        )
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

  /** Asset lifecycle history for asset root or org/contact via installed/owner/custodian links. */
  async assetHistory(
    rootType: TimelineRootType,
    rootId: number,
    ctx?: CollectorContext,
  ): Promise<RawEvent[]> {
    let sql = '';
    const binds: number[] = [];
    if (rootType === 'asset') {
      sql = `SELECT h.id, h.asset_id, h.event_type, h.event_date, h.description, h.created_by_account_id, h.created_at
             FROM asset_history h
             WHERE h.asset_id = ?
             ORDER BY h.event_date DESC, h.id DESC LIMIT 200`;
      binds.push(rootId);
    } else if (rootType === 'organization_unit') {
      const filter = orgIdFilter(ctx?.orgIds, rootId);
      sql = `SELECT h.id, h.asset_id, h.event_type, h.event_date, h.description, h.created_by_account_id, h.created_at
             FROM asset_history h
             INNER JOIN asset a ON a.id = h.asset_id
             WHERE a.archived_at IS NULL
               AND (a.owner_organization_unit_id ${filter.clause}
                    OR a.installed_organization_unit_id ${filter.clause})
             ORDER BY h.event_date DESC, h.id DESC LIMIT 200`;
      binds.push(...filter.binds, ...filter.binds);
    } else if (rootType === 'contact') {
      sql = `SELECT h.id, h.asset_id, h.event_type, h.event_date, h.description, h.created_by_account_id, h.created_at
             FROM asset_history h
             INNER JOIN asset a ON a.id = h.asset_id
             WHERE a.archived_at IS NULL AND a.custodian_contact_id = ?
             ORDER BY h.event_date DESC, h.id DESC LIMIT 200`;
      binds.push(rootId);
    } else {
      return [];
    }
    const rows = await this.db
      .prepare(sql)
      .bind(...binds)
      .all<{
        id: number;
        asset_id: number;
        event_type: string;
        event_date: string;
        description: string;
        created_by_account_id: number;
        created_at: string;
      }>();
    return rows.results.map((row) => ({
      sourceType: 'asset_history',
      sourceId: row.id,
      occurredAt: row.created_at,
      eventType: assetHistoryEventType(row.event_type),
      module: 'asset' as const,
      title: `asset.${row.event_type} #${row.asset_id}`,
      summary: row.description.length < 300 ? row.description : null,
      actorAccountId: row.created_by_account_id,
    }));
  }

  /** Service case lifecycle, actions and audits aggregated per root. */
  async serviceCaseEvents(
    rootType: TimelineRootType,
    rootId: number,
    ctx?: CollectorContext,
  ): Promise<RawEvent[]> {
    const events: RawEvent[] = [];
    let caseIds: number[] = [];

    if (rootType === 'service_case') {
      caseIds = [rootId];
      const row = await this.db
        .prepare(
          `SELECT id, case_no, subject, status, owner_account_id, reported_at, created_at
           FROM service_case WHERE id = ? AND archived_at IS NULL`,
        )
        .bind(rootId)
        .first<{
          id: number;
          case_no: string;
          subject: string;
          status: string;
          owner_account_id: number;
          reported_at: string;
          created_at: string;
        }>();
      if (row) {
        events.push({
          sourceType: 'service_case',
          sourceId: row.id,
          occurredAt: row.reported_at,
          eventType: 'service_case_created',
          module: 'service',
          title: `service.created ${row.case_no} ${row.subject}`,
          summary: row.status,
          actorAccountId: row.owner_account_id,
        });
      }
    } else if (rootType === 'asset') {
      const rows = await this.db
        .prepare(
          `SELECT id FROM service_case WHERE asset_id = ? AND archived_at IS NULL
           ORDER BY reported_at DESC, id DESC LIMIT 200`,
        )
        .bind(rootId)
        .all<{ id: number }>();
      caseIds = rows.results.map((row) => row.id);
      for (const caseRow of rows.results) {
        const detail = await this.db
          .prepare(
            `SELECT case_no, subject, owner_account_id, reported_at FROM service_case WHERE id = ?`,
          )
          .bind(caseRow.id)
          .first<{
            case_no: string;
            subject: string;
            owner_account_id: number;
            reported_at: string;
          }>();
        if (detail) {
          events.push({
            sourceType: 'service_case',
            sourceId: caseRow.id,
            occurredAt: detail.reported_at,
            eventType: 'service_case_created',
            module: 'service',
            title: `service.created ${detail.case_no} ${detail.subject}`,
            summary: null,
            actorAccountId: detail.owner_account_id,
          });
        }
      }
    } else if (rootType === 'organization_unit') {
      const filter = orgIdFilter(ctx?.orgIds, rootId);
      const rows = await this.db
        .prepare(
          `SELECT sc.id, sc.case_no, sc.subject, sc.owner_account_id, sc.reported_at
           FROM service_case sc
           INNER JOIN asset a ON a.id = sc.asset_id
           WHERE sc.archived_at IS NULL AND a.archived_at IS NULL
             AND a.installed_organization_unit_id ${filter.clause}
           ORDER BY sc.reported_at DESC, sc.id DESC LIMIT 200`,
        )
        .bind(...filter.binds)
        .all<{
          id: number;
          case_no: string;
          subject: string;
          owner_account_id: number;
          reported_at: string;
        }>();
      caseIds = rows.results.map((row) => row.id);
      for (const row of rows.results) {
        events.push({
          sourceType: 'service_case',
          sourceId: row.id,
          occurredAt: row.reported_at,
          eventType: 'service_case_created',
          module: 'service',
          title: `service.created ${row.case_no} ${row.subject}`,
          summary: null,
          actorAccountId: row.owner_account_id,
        });
      }
    } else if (rootType === 'contact') {
      const rows = await this.db
        .prepare(
          `SELECT id, case_no, subject, owner_account_id, reported_at FROM service_case
           WHERE reported_by_contact_id = ? AND archived_at IS NULL
           ORDER BY reported_at DESC, id DESC LIMIT 200`,
        )
        .bind(rootId)
        .all<{
          id: number;
          case_no: string;
          subject: string;
          owner_account_id: number;
          reported_at: string;
        }>();
      caseIds = rows.results.map((row) => row.id);
      for (const row of rows.results) {
        events.push({
          sourceType: 'service_case',
          sourceId: row.id,
          occurredAt: row.reported_at,
          eventType: 'service_case_created',
          module: 'service',
          title: `service.created ${row.case_no} ${row.subject}`,
          summary: null,
          actorAccountId: row.owner_account_id,
        });
      }
    }

    if (caseIds.length === 0) {
      return events;
    }

    const placeholders = caseIds.map(() => '?').join(',');
    const audits = await this.db
      .prepare(
        `SELECT id, entity_id, action, account_id, created_at FROM audit_log
         WHERE entity_type = 'service_case' AND entity_id IN (${placeholders})
           AND action IN ('service_case.change_status','service_case.resolve','service_case.close','service_case.cancel')
         ORDER BY created_at DESC, id DESC LIMIT 400`,
      )
      .bind(...caseIds)
      .all<{
        id: number;
        entity_id: number;
        action: string;
        account_id: number | null;
        created_at: string;
      }>();
    for (const row of audits.results) {
      events.push({
        sourceType: 'service_case_audit',
        sourceId: row.id,
        occurredAt: row.created_at,
        eventType: serviceAuditEventType(row.action),
        module: 'service',
        title: row.action,
        summary: null,
        actorAccountId: row.account_id,
      });
    }

    const actions = await this.db
      .prepare(
        `SELECT id, service_case_id, action_at, handler_account_id, action_type, description, voided_at
         FROM service_action
         WHERE service_case_id IN (${placeholders})
         ORDER BY action_at DESC, id DESC LIMIT 400`,
      )
      .bind(...caseIds)
      .all<{
        id: number;
        service_case_id: number;
        action_at: string;
        handler_account_id: number;
        action_type: string;
        description: string;
        voided_at: string | null;
      }>();
    for (const row of actions.results) {
      events.push({
        sourceType: 'service_action',
        sourceId: row.id,
        occurredAt: row.action_at,
        eventType: 'service_action',
        module: 'service',
        title: `service.action ${row.action_type}${row.voided_at ? ' (voided)' : ''}`,
        summary: row.description.length < 300 ? row.description : null,
        actorAccountId: row.handler_account_id,
        metadata: row.voided_at ? { isVoided: true } : undefined,
      });
    }

    return events;
  }

  /** Contract lifecycle and payment events for contract root or org via contract_party. */
  async contractEvents(
    rootType: TimelineRootType,
    rootId: number,
    ctx?: CollectorContext,
  ): Promise<RawEvent[]> {
    const events: RawEvent[] = [];
    let contractIds: number[] = [];

    if (rootType === 'contract') {
      contractIds = [rootId];
      const row = await this.db
        .prepare(
          `SELECT id, contract_no, title, owner_account_id, created_at FROM contract WHERE id = ?`,
        )
        .bind(rootId)
        .first<{
          id: number;
          contract_no: string;
          title: string;
          owner_account_id: number;
          created_at: string;
        }>();
      if (row) {
        events.push({
          sourceType: 'contract',
          sourceId: row.id,
          occurredAt: row.created_at,
          eventType: 'contract_created',
          module: 'contract',
          title: `contract.created ${row.contract_no} ${row.title}`,
          summary: null,
          actorAccountId: row.owner_account_id,
        });
      }
    } else if (rootType === 'organization_unit') {
      const filter = orgIdFilter(ctx?.orgIds, rootId);
      const rows = await this.db
        .prepare(
          `SELECT c.id, c.contract_no, c.title, c.owner_account_id, c.created_at
           FROM contract c
           INNER JOIN contract_party cp ON cp.contract_id = c.id
           WHERE cp.organization_unit_id ${filter.clause} AND c.archived_at IS NULL
           ORDER BY c.updated_at DESC, c.id DESC LIMIT 200`,
        )
        .bind(...filter.binds)
        .all<{
          id: number;
          contract_no: string;
          title: string;
          owner_account_id: number;
          created_at: string;
        }>();
      contractIds = rows.results.map((row) => row.id);
      for (const row of rows.results) {
        events.push({
          sourceType: 'contract',
          sourceId: row.id,
          occurredAt: row.created_at,
          eventType: 'contract_created',
          module: 'contract',
          title: `contract.created ${row.contract_no} ${row.title}`,
          summary: null,
          actorAccountId: row.owner_account_id,
        });
      }
    } else if (rootType === 'contact') {
      const rows = await this.db
        .prepare(
          `SELECT DISTINCT c.id, c.contract_no, c.title, c.owner_account_id, c.created_at
           FROM contract c
           INNER JOIN contract_party cp ON cp.contract_id = c.id
           INNER JOIN contact_affiliation ca ON ca.organization_unit_id = cp.organization_unit_id
           WHERE ca.contact_id = ? AND ca.end_date IS NULL AND c.archived_at IS NULL
           ORDER BY c.updated_at DESC, c.id DESC LIMIT 200`,
        )
        .bind(rootId)
        .all<{
          id: number;
          contract_no: string;
          title: string;
          owner_account_id: number;
          created_at: string;
        }>();
      contractIds = rows.results.map((row) => row.id);
      for (const row of rows.results) {
        events.push({
          sourceType: 'contract',
          sourceId: row.id,
          occurredAt: row.created_at,
          eventType: 'contract_created',
          module: 'contract',
          title: `contract.created ${row.contract_no} ${row.title}`,
          summary: null,
          actorAccountId: row.owner_account_id,
        });
      }
    }

    if (contractIds.length === 0) {
      return events;
    }

    const placeholders = contractIds.map(() => '?').join(',');
    const audits = await this.db
      .prepare(
        `SELECT id, entity_id, action, account_id, created_at FROM audit_log
         WHERE entity_type = 'contract' AND entity_id IN (${placeholders})
         ORDER BY created_at DESC, id DESC LIMIT 400`,
      )
      .bind(...contractIds)
      .all<{
        id: number;
        entity_id: number;
        action: string;
        account_id: number | null;
        created_at: string;
      }>();
    for (const row of audits.results) {
      if (row.action === 'contract.create') continue;
      events.push({
        sourceType: 'contract_audit',
        sourceId: row.id,
        occurredAt: row.created_at,
        eventType: contractAuditEventType(row.action),
        module: 'contract',
        title: row.action,
        summary: null,
        actorAccountId: row.account_id,
      });
    }

    const receipts = await this.db
      .prepare(
        `SELECT r.id, r.received_date, r.amount_cents, r.voided_at, r.reversal_of_receipt_id,
                r.created_by_account_id, r.created_at, pi.contract_id
         FROM payment_receipt r
         INNER JOIN payment_installment pi ON pi.id = r.payment_installment_id
         WHERE pi.contract_id IN (${placeholders})
         ORDER BY r.received_date DESC, r.id DESC LIMIT 400`,
      )
      .bind(...contractIds)
      .all<{
        id: number;
        received_date: string;
        amount_cents: number;
        voided_at: string | null;
        reversal_of_receipt_id: number | null;
        created_by_account_id: number;
        created_at: string;
        contract_id: number;
      }>();
    for (const row of receipts.results) {
      const suffix = row.voided_at ? ' (voided)' : row.reversal_of_receipt_id ? ' (reversal)' : '';
      events.push({
        sourceType: 'payment_receipt',
        sourceId: row.id,
        occurredAt: row.created_at,
        eventType: 'contract_receipt',
        module: 'contract',
        title: `contract.receipt ${row.received_date}${suffix}`,
        summary: `${row.amount_cents}`,
        actorAccountId: row.created_by_account_id,
        metadata: row.voided_at ? { isVoided: true } : undefined,
      });
    }

    return events;
  }
}
