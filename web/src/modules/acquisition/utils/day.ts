const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const CLOSED_STAGES = new Set(['result', 'contract', 'terminated']);

export type DeadlineFilterBucket =
  | 'within_3d'
  | 'within_7d'
  | 'within_30d'
  | 'over_30d'
  | 'overdue'
  | 'unannounced_or_closed';

export const DEADLINE_FILTER_OPTIONS: { id: DeadlineFilterBucket; label: string }[] = [
  { id: 'within_3d', label: '3天内' },
  { id: 'within_7d', label: '7天内' },
  { id: 'within_30d', label: '30天内' },
  { id: 'over_30d', label: '30天以上' },
  { id: 'overdue', label: '已逾期' },
  { id: 'unannounced_or_closed', label: '未公布或已结案' },
];

export function utc8DateKey(value: string | number) {
  const time = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(time) ? new Date(time + UTC8_OFFSET_MS).toISOString().slice(0, 10) : '';
}

export function isUtc8Today(value: string, now = Date.now()) {
  const candidateDay = utc8DateKey(value);
  return candidateDay !== '' && candidateDay === utc8DateKey(now);
}

/**
 * Compute calendar days remaining until a YYYY-MM-DD deadline in UTC+8.
 * Returns null when the stage is already closed or no valid deadline date exists.
 */
export function deadlineDaysRemaining(
  stage: string | undefined,
  deadlineDate: string | undefined,
  now = Date.now(),
): number | null {
  if (stage && CLOSED_STAGES.has(stage)) return null;
  if (!deadlineDate || !/^\d{4}-\d{2}-\d{2}$/.test(deadlineDate)) return null;
  const todayKey = utc8DateKey(now);
  if (!todayKey) return null;
  const targetMs = Date.parse(`${deadlineDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayKey}T00:00:00Z`);
  if (!Number.isFinite(targetMs) || !Number.isFinite(todayMs)) return null;
  return Math.round((targetMs - todayMs) / MS_PER_DAY);
}

export function matchesDeadlineBuckets(
  daysRemaining: number | null,
  selected: readonly DeadlineFilterBucket[],
): boolean {
  if (selected.length === 0) return true;
  return selected.some((bucket) => {
    switch (bucket) {
      case 'unannounced_or_closed':
        return daysRemaining === null;
      case 'overdue':
        return daysRemaining !== null && daysRemaining < 0;
      case 'within_3d':
        return daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 3;
      case 'within_7d':
        return daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 7;
      case 'within_30d':
        return daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 30;
      case 'over_30d':
        return daysRemaining !== null && daysRemaining > 30;
    }
  });
}
