import { describe, expect, it } from 'vitest';
import {
  deadlineDaysRemaining,
  isUtc8Today,
  matchesDeadlineBuckets,
  utc8DateKey,
} from '../../web/src/modules/acquisition/utils/day';

describe('acquisition UTC+8 day boundary', () => {
  const noonOnNov5 = Date.parse('2026-11-05T04:00:00.000Z');

  it('classifies first-seen time by the UTC+8 calendar day', () => {
    expect(isUtc8Today('2026-11-04T16:00:00.000Z', noonOnNov5)).toBe(true);
    expect(isUtc8Today('2026-11-05T15:59:59.999Z', noonOnNov5)).toBe(true);
    expect(isUtc8Today('2026-11-04T15:59:59.999Z', noonOnNov5)).toBe(false);
    expect(isUtc8Today('2026-11-05T16:00:00.000Z', noonOnNov5)).toBe(false);
  });

  it('formats timestamp to UTC+8 YYYY-MM-DD date key', () => {
    expect(utc8DateKey('2026-11-04T16:00:00.000Z')).toBe('2026-11-05');
    expect(utc8DateKey('2026-11-04T15:59:59.999Z')).toBe('2026-11-04');
    expect(utc8DateKey(noonOnNov5)).toBe('2026-11-05');
    expect(utc8DateKey('not-a-date')).toBe('');
  });

  it('rejects invalid timestamps', () => {
    expect(isUtc8Today('not-a-date', noonOnNov5)).toBe(false);
  });

  it('computes calendar days remaining in UTC+8 and ignores closed stages', () => {
    expect(deadlineDaysRemaining('open', '2026-11-05', noonOnNov5)).toBe(0);
    expect(deadlineDaysRemaining('open', '2026-11-08', noonOnNov5)).toBe(3);
    expect(deadlineDaysRemaining('failed', '2026-11-04', noonOnNov5)).toBe(-1);
    expect(deadlineDaysRemaining('result', '2026-11-08', noonOnNov5)).toBeNull();
    expect(deadlineDaysRemaining('contract', '2026-11-08', noonOnNov5)).toBeNull();
    expect(deadlineDaysRemaining('terminated', '2026-11-08', noonOnNov5)).toBeNull();
    expect(deadlineDaysRemaining('open', undefined, noonOnNov5)).toBeNull();
  });

  it('matches inclusive remaining-days buckets', () => {
    expect(matchesDeadlineBuckets(2, ['within_3d'])).toBe(true);
    expect(matchesDeadlineBuckets(2, ['within_7d'])).toBe(true);
    expect(matchesDeadlineBuckets(5, ['within_3d'])).toBe(false);
    expect(matchesDeadlineBuckets(5, ['within_7d'])).toBe(true);
    expect(matchesDeadlineBuckets(15, ['within_30d'])).toBe(true);
    expect(matchesDeadlineBuckets(35, ['over_30d'])).toBe(true);
    expect(matchesDeadlineBuckets(-2, ['overdue'])).toBe(true);
    expect(matchesDeadlineBuckets(null, ['unannounced_or_closed'])).toBe(true);
    expect(matchesDeadlineBuckets(null, [])).toBe(true);
  });
});
