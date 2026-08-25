import type { TimelineEventType, TimelineRootType } from '@ruiding/shared';

export interface RawEvent {
  sourceType: string;
  sourceId: number;
  occurredAt: string;
  eventType: TimelineEventType;
  module: 'work' | 'research' | 'opportunity' | 'customer_map';
  title: string;
  summary: string | null;
  actorAccountId: number | null;
}

export const MODULE_PRIORITY: Record<RawEvent['module'], number> = {
  customer_map: 0,
  research: 1,
  opportunity: 2,
  work: 3,
};

export const LINK_COLUMN: Record<TimelineRootType, string> = {
  organization_unit: 'organization_unit_id',
  contact: 'contact_id',
  research_project: 'research_project_id',
  procurement_need: 'procurement_need_id',
  opportunity: 'opportunity_id',
};

export function moduleOfLinks(row: {
  opportunity_id: number | null;
  research_project_id: number | null;
  procurement_need_id: number | null;
}): RawEvent['module'] {
  if (row.opportunity_id) return 'opportunity';
  if (row.research_project_id || row.procurement_need_id) return 'research';
  return 'customer_map';
}
