import type { TimelineEvent, TimelineEventType, TimelineRootType } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { TimelineEventCollector } from './timeline-collectors';
import {
  collectOrgSubtree,
  MODULE_PRIORITY,
  stableEventId,
  type CollectorContext,
  type RawEvent,
  type TimelineModule,
} from './timeline-shared';

const SEPARATOR = '~';

function toAnchor(event: RawEvent) {
  return {
    occurredAt: event.occurredAt,
    prio: MODULE_PRIORITY[event.module],
    sourceType: event.sourceType,
    sourceId: event.sourceId,
  };
}

function encodeCursor(event: RawEvent): string {
  const anchor = toAnchor(event);
  return [anchor.occurredAt, anchor.prio, anchor.sourceType, anchor.sourceId].join(SEPARATOR);
}

function decodeCursor(cursor: string): ReturnType<typeof toAnchor> {
  const parts = cursor.split(SEPARATOR);
  const occurredAt = parts[0];
  if (parts.length !== 4 || !occurredAt || !Number.isFinite(Number(parts[3]))) {
    throw new AppError('VALIDATION_ERROR', '列表位置失效了，请刷新页面后再继续往下翻', { cursor: 'invalid' });
  }
  return {
    occurredAt,
    prio: Number(parts[1]),
    sourceType: parts[2] ?? '',
    sourceId: Number(parts[3]),
  };
}

function dedupeEvents(events: RawEvent[]): RawEvent[] {
  const seen = new Map<string, RawEvent>();
  for (const event of events) {
    const id = stableEventId(event);
    if (!seen.has(id)) {
      seen.set(id, event);
    }
  }
  return [...seen.values()];
}

function toTimelineEvent(
  event: RawEvent,
  rootEntity: { type: TimelineRootType; id: number },
  canViewContractAmount: boolean,
): TimelineEvent {
  // 到款金额归合同额权限；无权时只保留事件，不展示金额。
  const summary =
    event.eventType === 'contract_receipt' && !canViewContractAmount ? null : event.summary;
  const item: TimelineEvent = {
    eventId: stableEventId(event),
    occurredAt: event.occurredAt as TimelineEvent['occurredAt'],
    eventType: event.eventType,
    category: categoryOfModule(event.module),
    title: event.title,
    summary,
    actorAccountId: event.actorAccountId,
    rootEntity,
    sourceEntity: { type: event.sourceType, id: event.sourceId },
    sourceId: event.sourceId,
    link: linkForModule(event.module),
  };
  if (event.metadata?.isVoided) {
    item.isVoided = true;
  }
  return item;
}

export class TimelineService {
  constructor(private readonly db: D1Database) {}

  private async allowedModules(accountId: number | undefined, isAdmin: boolean): Promise<Set<string>> {
    if (isAdmin) {
      return new Set([
        'work',
        'opportunity',
        'customer_map',
        'contract',
        'asset',
        'service',
      ]);
    }
    if (!accountId) {
      return new Set();
    }
    const rows = await this.db
      .prepare('SELECT module FROM account_permission WHERE account_id = ? AND can_view = 1')
      .bind(accountId)
      .all<{ module: string }>();
    const allowed = new Set(rows.results.map((row) => row.module));
    // Research is an alternate entry permission for the merged opportunity module.
    if (allowed.has('research')) allowed.add('opportunity');
    return allowed;
  }

  /** < 0 when event sorts strictly before the anchor (older or lower priority). */
  private compare(
    event: RawEvent,
    anchor: { occurredAt: string; prio: number; sourceType: string; sourceId: number },
  ): number {
    const cmpTime = event.occurredAt.localeCompare(anchor.occurredAt);
    if (cmpTime !== 0) return cmpTime;
    const prio = MODULE_PRIORITY[event.module];
    if (prio !== anchor.prio) return prio - anchor.prio;
    if (event.sourceType !== anchor.sourceType) {
      return event.sourceType.localeCompare(anchor.sourceType);
    }
    return event.sourceId - anchor.sourceId;
  }

  async events(input: {
    entityType: TimelineRootType;
    entityId: number;
    cursor?: string;
    eventType?: TimelineEventType;
    limit: number;
    includeSubtree?: boolean;
    accountId?: number;
    isAdmin: boolean;
    canViewContractAmount: boolean;
  }): Promise<{ items: TimelineEvent[]; nextCursor: string | null }> {
    const collector = new TimelineEventCollector(this.db);
    const rootEntity = { type: input.entityType, id: input.entityId };

    let collectorCtx: CollectorContext | undefined;
    if (input.entityType === 'organization_unit') {
      const includeSubtree = input.includeSubtree ?? true;
      collectorCtx = {
        orgIds: includeSubtree
          ? await collectOrgSubtree(this.db, input.entityId)
          : [input.entityId],
      };
    }

    const collect = (fn: (c: TimelineEventCollector) => Promise<RawEvent[]>) => fn(collector);
    const all = await Promise.all([
      collect((c) => c.activities(input.entityType, input.entityId, collectorCtx)),
      collect((c) => c.tasks(input.entityType, input.entityId, collectorCtx)),
      collect((c) => c.opportunityStages(input.entityType, input.entityId, collectorCtx)),
      collect((c) => c.assetHistory(input.entityType, input.entityId, collectorCtx)),
      collect((c) => c.serviceCaseEvents(input.entityType, input.entityId, collectorCtx)),
      collect((c) => c.contractEvents(input.entityType, input.entityId, collectorCtx)),
    ]);

    let merged = dedupeEvents(all.flat());
    if (input.eventType) {
      merged = merged.filter((event) => event.eventType === input.eventType);
    }
    const anchor = input.cursor ? decodeCursor(input.cursor) : null;
    if (anchor) {
      merged = merged.filter((event) => this.compare(event, anchor) < 0);
    }
    merged.sort((a, b) => -this.compare(a, toAnchor(b)));

    const allowed = await this.allowedModules(input.accountId, input.isAdmin);
    const items: TimelineEvent[] = [];
    let lastRaw: RawEvent | null = null;
    for (const event of merged) {
      if (items.length >= input.limit) break;
      if (!allowed.has(event.module)) continue;
      lastRaw = event;
      items.push(toTimelineEvent(event, rootEntity, input.canViewContractAmount));
    }

    const remaining =
      lastRaw === null
        ? false
        : merged.some((event) => {
            if (!allowed.has(event.module)) return false;
            return this.compare(event, toAnchor(lastRaw!)) < 0;
          });
    const nextCursor = remaining && lastRaw ? encodeCursor(lastRaw) : null;
    return { items, nextCursor };
  }
}

function categoryOfModule(module: TimelineModule): TimelineEvent['category'] {
  if (module === 'opportunity') return 'opportunity';
  if (module === 'contract') return 'contract';
  if (module === 'asset') return 'asset';
  if (module === 'service') return 'service';
  return 'work';
}

function linkForModule(module: TimelineModule): string {
  if (module === 'customer_map') return '/organizations';
  if (module === 'contract') return '/contracts';
  if (module === 'asset') return '/assets';
  if (module === 'service') return '/service-cases';
  if (module === 'opportunity') return '/opportunities';
  return '/workbench';
}
