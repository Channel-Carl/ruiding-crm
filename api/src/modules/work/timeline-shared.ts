import type { TimelineEventType, TimelineRootType } from '@ruiding/shared';

export type TimelineModule =
  | 'work'
  | 'research'
  | 'opportunity'
  | 'customer_map'
  | 'contract'
  | 'asset'
  | 'service';

export interface RawEvent {
  sourceType: string;
  sourceId: number;
  occurredAt: string;
  eventType: TimelineEventType;
  module: TimelineModule;
  title: string;
  summary: string | null;
  actorAccountId: number | null;
  metadata?: {
    isVoided?: boolean;
  };
}

export interface CollectorContext {
  /** Resolved org ids when querying organization_unit (self ± subtree). */
  orgIds?: number[];
}

const ORG_SUBTREE_MAX_DEPTH = 8;

/** Collect self and descendant org ids up to a bounded depth; skips archived nodes. */
export async function collectOrgSubtree(
  db: D1Database,
  rootId: number,
  maxDepth = ORG_SUBTREE_MAX_DEPTH,
): Promise<number[]> {
  const ids = new Set<number>([rootId]);
  let frontier = [rootId];
  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const placeholders = frontier.map(() => '?').join(',');
    const rows = await db
      .prepare(
        `SELECT id FROM organization_unit
         WHERE parent_id IN (${placeholders}) AND archived_at IS NULL`,
      )
      .bind(...frontier)
      .all<{ id: number }>();
    frontier = [];
    for (const row of rows.results) {
      if (!ids.has(row.id)) {
        ids.add(row.id);
        frontier.push(row.id);
      }
    }
  }
  return [...ids];
}

export function orgIdFilter(orgIds: number[] | undefined, rootId: number): { clause: string; binds: number[] } {
  const ids = orgIds && orgIds.length > 0 ? orgIds : [rootId];
  if (ids.length === 1) {
    return { clause: '= ?', binds: [ids[0]!] };
  }
  return { clause: `IN (${ids.map(() => '?').join(',')})`, binds: ids };
}

export function stableEventId(event: Pick<RawEvent, 'sourceType' | 'sourceId' | 'eventType'>): string {
  return `${event.sourceType}:${event.sourceId}:${event.eventType}`;
}

export const MODULE_PRIORITY: Record<TimelineModule, number> = {
  customer_map: 0,
  research: 1,
  opportunity: 2,
  work: 3,
  contract: 4,
  asset: 5,
  service: 6,
};

/** Column on activity for direct FK links; null when collectors use bespoke joins. */
export const ACTIVITY_LINK_COLUMN: Record<TimelineRootType, string | null> = {
  organization_unit: 'organization_unit_id',
  contact: 'contact_id',
  research_project: 'research_project_id',
  procurement_need: 'procurement_need_id',
  opportunity: 'opportunity_id',
  contract: null,
  asset: null,
  service_case: null,
};

/** Column on task for direct FK links. */
export const TASK_LINK_COLUMN: Record<TimelineRootType, string | null> = {
  organization_unit: 'organization_unit_id',
  contact: 'contact_id',
  research_project: null,
  procurement_need: 'procurement_need_id',
  opportunity: 'opportunity_id',
  contract: null,
  asset: null,
  service_case: 'service_case_id',
};

const ASSET_HISTORY_EVENT: Record<string, TimelineEventType> = {
  created: 'asset_created',
  delivery: 'asset_delivery',
  installation: 'asset_installation',
  acceptance: 'asset_acceptance',
  transfer: 'asset_transfer',
  status_change: 'asset_status',
  service_summary: 'asset_service',
  retirement: 'asset_retirement',
  correction: 'asset_correction',
};

export function assetHistoryEventType(eventType: string): TimelineEventType {
  return ASSET_HISTORY_EVENT[eventType] ?? 'asset_status';
}

const CONTRACT_AUDIT_EVENT: Record<string, TimelineEventType> = {
  'contract.create': 'contract_created',
  'contract.sign': 'contract_signed',
  'contract.sign_with_win': 'contract_signed',
  'contract.start_performance': 'contract_status',
  'contract.complete': 'contract_status',
  'contract.cancel': 'contract_status',
  'contract.update': 'contract_status',
  'contract.parties': 'contract_status',
  'contract.items': 'contract_status',
  'contract.opportunities': 'contract_status',
};

export function contractAuditEventType(action: string): TimelineEventType {
  return CONTRACT_AUDIT_EVENT[action] ?? 'contract_status';
}

const SERVICE_AUDIT_EVENT: Record<string, TimelineEventType> = {
  'service_case.create': 'service_case_created',
  'service_case.change_status': 'service_case_status',
  'service_case.resolve': 'service_case_resolved',
  'service_case.close': 'service_case_closed',
  'service_case.cancel': 'service_case_cancelled',
};

export function serviceAuditEventType(action: string): TimelineEventType {
  return SERVICE_AUDIT_EVENT[action] ?? 'service_case_status';
}

export function moduleOfLinks(row: {
  opportunity_id: number | null;
  research_project_id: number | null;
  procurement_need_id: number | null;
}): RawEvent['module'] {
  if (row.opportunity_id) return 'opportunity';
  if (row.research_project_id || row.procurement_need_id) return 'research';
  return 'customer_map';
}
