import {
  DEFAULT_STALE_DAYS_BY_STAGE,
  type OpportunityHealth,
  type OpportunityStage,
} from '@ruiding/shared';

export type StaleDaysConfig = Partial<Record<OpportunityStage, number>> & Record<string, unknown>;

/** Reads the admin-configurable stale thresholds; falls back to frozen defaults on bad JSON. */
export function parseStaleDaysConfig(raw: string | null): Record<OpportunityStage, number> {
  if (raw === null) {
    return { ...DEFAULT_STALE_DAYS_BY_STAGE };
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('not an object');
    }
    const merged = { ...DEFAULT_STALE_DAYS_BY_STAGE };
    for (const stage of Object.keys(DEFAULT_STALE_DAYS_BY_STAGE) as OpportunityStage[]) {
      const value = parsed[stage];
      if (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 3650) {
        merged[stage] = Math.trunc(value);
      }
    }
    return merged;
  } catch {
    // Invalid configuration must not break dashboards: fall back to frozen defaults.
    return { ...DEFAULT_STALE_DAYS_BY_STAGE };
  }
}

/**
 * Calendar-day difference between two UTC timestamps measured on the
 * Asia/Shanghai (UTC+8) calendar, matching the frozen business rule.
 */
export function shanghaiCalendarDays(fromIso: string, toIso: string): number {
  const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
  const fromDay = Math.floor((Date.parse(fromIso) + SHANGHAI_OFFSET_MS) / 86_400_000);
  const toDay = Math.floor((Date.parse(toIso) + SHANGHAI_OFFSET_MS) / 86_400_000);
  return toDay - fromDay;
}

/**
 * Health is computed at query time and never stored:
 * - blocked wins over everything when current_blocker is set;
 * - stale when the anchor (last meaningful activity or creation) exceeds the stage threshold;
 * - attention at >= 80% of the threshold;
 * - healthy otherwise.
 */
export function computeOpportunityHealth(input: {
  currentBlocker: string | null;
  stage: OpportunityStage;
  lastMeaningfulActivityAt: string | null;
  createdAt: string;
  now: string;
  staleDaysByStage?: Record<OpportunityStage, number>;
}): { health: OpportunityHealth; staleDays: number } {
  if (
    input.currentBlocker !== null &&
    input.currentBlocker !== undefined &&
    input.currentBlocker.trim() !== ''
  ) {
    return { health: 'blocked', staleDays: 0 };
  }
  const thresholds = input.staleDaysByStage ?? DEFAULT_STALE_DAYS_BY_STAGE;
  const anchor = input.lastMeaningfulActivityAt ?? input.createdAt;
  const staleDays = shanghaiCalendarDays(anchor, input.now);
  const threshold = thresholds[input.stage] ?? DEFAULT_STALE_DAYS_BY_STAGE[input.stage];
  if (staleDays > threshold) {
    return { health: 'stale', staleDays };
  }
  if (staleDays * 5 >= threshold * 4) {
    return { health: 'attention', staleDays };
  }
  return { health: 'healthy', staleDays };
}

export function isMissingNextAction(nextActionSummary: string | null, nextActionDueDate: string | null): boolean {
  return nextActionSummary === null || nextActionSummary.trim() === '' || nextActionDueDate === null;
}

/** Safe integer sum of quantity × unit price rows. Throws when the result exceeds a safe integer. */
export function sumLineAmounts(rows: Array<{ quantity: number; unitPriceCents: number }>): number {
  let total = 0;
  for (const row of rows) {
    const line = row.quantity * row.unitPriceCents;
    if (!Number.isSafeInteger(line)) {
      throw new Error('amount overflow');
    }
    total += line;
    if (!Number.isSafeInteger(total)) {
      throw new Error('amount overflow');
    }
  }
  return total;
}
