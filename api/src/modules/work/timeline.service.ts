import type { TimelineEvent, TimelineEventType, TimelineRootType } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { TimelineEventCollector } from './timeline-collectors';
import { MODULE_PRIORITY, type RawEvent } from './timeline-shared';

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
    throw new AppError('VALIDATION_ERROR', '游标格式不正确', { cursor: 'invalid' });
  }
  return {
    occurredAt,
    prio: Number(parts[1]),
    sourceType: parts[2] ?? '',
    sourceId: Number(parts[3]),
  };
}

export class TimelineService {
  constructor(private readonly db: D1Database) {}

  private async allowedModules(accountId: number | undefined, isAdmin: boolean): Promise<Set<string>> {
    if (isAdmin) {
      return new Set(['work', 'research', 'opportunity', 'customer_map']);
    }
    if (!accountId) {
      return new Set();
    }
    const rows = await this.db
      .prepare('SELECT module FROM account_permission WHERE account_id = ? AND can_view = 1')
      .bind(accountId)
      .all<{ module: string }>();
    return new Set(rows.results.map((row) => row.module));
  }

  /** < 0 when event sorts strictly before the anchor (older or lower priority). */
  private compare(event: RawEvent, anchor: { occurredAt: string; prio: number; sourceType: string; sourceId: number }): number {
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
    accountId?: number;
    isAdmin: boolean;
  }): Promise<{ items: TimelineEvent[]; nextCursor: string | null }> {
    const collector = new TimelineEventCollector(this.db);
    const all = await Promise.all([
      collector.activities(input.entityType, input.entityId),
      collector.tasks(input.entityType, input.entityId),
      collector.opportunityStages(input.entityType, input.entityId),
      collector.projectNeedAudits(input.entityType, input.entityId),
      collector.creations(input.entityType, input.entityId),
    ]);
    let merged = all.flat();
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
      items.push({
        eventId: `${event.sourceType}:${event.sourceId}:${event.eventType}`,
        occurredAt: event.occurredAt,
        eventType: event.eventType,
        category:
          event.module === 'opportunity'
            ? 'opportunity'
            : event.module === 'research'
              ? 'research'
              : 'work',
        title: event.title,
        summary: event.summary,
        actorAccountId: event.actorAccountId,
        rootEntity: { type: input.entityType, id: input.entityId },
        sourceId: event.sourceId,
        link: `/${event.module}`,
      } as TimelineEvent);
    }
    const remaining =
      lastRaw === null
        ? false
        : merged.some((event) => this.compare(event, toAnchor(lastRaw!)) > 0);
    const nextCursor = remaining && lastRaw ? encodeCursor(lastRaw) : null;
    return { items, nextCursor };
  }
}
