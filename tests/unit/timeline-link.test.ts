import { describe, expect, it } from 'vitest';
import type { TimelineEvent } from '@ruiding/shared';
import { resolveTimelineEventLink } from '../../web/src/lib/timeline-link';

function event(partial: Partial<TimelineEvent> & Pick<TimelineEvent, 'sourceEntity' | 'rootEntity'>): TimelineEvent {
  return {
    eventId: 'test',
    occurredAt: '2026-09-08T00:00:00.000Z',
    eventType: 'activity',
    category: 'work',
    title: 'activity.test',
    summary: null,
    actorAccountId: null,
    sourceId: partial.sourceEntity.id,
    link: '/workbench',
    ...partial,
  };
}

describe('resolveTimelineEventLink', () => {
  it('routes contract audit events to the contract detail page', () => {
    const link = resolveTimelineEventLink(
      event({
        eventType: 'contract_sign',
        category: 'contract',
        sourceEntity: { type: 'contract_audit', id: 99 },
        rootEntity: { type: 'contract', id: 12 },
      }),
    );
    expect(link).toBe('/contracts/12');
  });

  it('routes opportunity activities to workbench with activityId', () => {
    const link = resolveTimelineEventLink(
      event({
        sourceEntity: { type: 'activity', id: 7 },
        rootEntity: { type: 'opportunity', id: 3 },
      }),
    );
    expect(link).toBe('/workbench?tab=activities&activityId=7');
  });
});
