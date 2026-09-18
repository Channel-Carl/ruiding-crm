import { describe, expect, it } from 'vitest';
import {
  addMonthsToBusinessDate,
  beijingBusinessDateRangeToUtcBounds,
  beijingCalendarDate,
  beijingDayBoundsFromUtc,
  beijingDayEndExclusiveUtc,
  beijingDayStartUtc,
  beijingToday,
  formatBeijingDateTime,
  isSameBeijingDay,
} from '@ruiding/shared';

describe('beijing time helpers', () => {
  it('maps UTC instants to Beijing calendar dates across midnight', () => {
    expect(beijingCalendarDate('2026-08-31T15:59:59.000Z')).toBe('2026-08-31');
    expect(beijingCalendarDate('2026-08-31T16:00:00.000Z')).toBe('2026-09-01');
    expect(beijingToday('2026-08-31T17:30:00.000Z')).toBe('2026-09-01');
  });

  it('uses left-closed right-open day bounds', () => {
    const start = beijingDayStartUtc('2026-09-08');
    const end = beijingDayEndExclusiveUtc('2026-09-08');
    expect(start).toBe('2026-09-07T16:00:00.000Z');
    expect(end).toBe('2026-09-08T16:00:00.000Z');
    expect(Date.parse('2026-09-07T16:30:00.000Z')).toBeGreaterThanOrEqual(Date.parse(start));
    expect(Date.parse('2026-09-07T16:30:00.000Z')).toBeLessThan(Date.parse(end));
    expect(Date.parse('2026-09-08T15:30:00.000Z')).toBeGreaterThanOrEqual(Date.parse(start));
    expect(Date.parse('2026-09-08T15:30:00.000Z')).toBeLessThan(Date.parse(end));
  });

  it('treats Beijing 00:30 and 23:30 on the same day as one calendar day', () => {
    const early = '2026-09-07T16:30:00.000Z';
    const late = '2026-09-08T15:30:00.000Z';
    expect(isSameBeijingDay(early, late)).toBe(true);
    const earlyBounds = beijingDayBoundsFromUtc(early);
    const lateBounds = beijingDayBoundsFromUtc(late);
    expect(earlyBounds).toEqual(lateBounds);
  });

  it('converts inclusive business date ranges to UTC bounds', () => {
    const range = beijingBusinessDateRangeToUtcBounds('2026-09-08', '2026-09-09');
    expect(range).toEqual({
      fromUtc: '2026-09-07T16:00:00.000Z',
      toUtcExclusive: '2026-09-09T16:00:00.000Z',
    });
  });

  it('adds months on business dates without timezone drift', () => {
    expect(addMonthsToBusinessDate('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsToBusinessDate('2025-12-15', 2)).toBe('2026-02-15');
  });

  it('formats UTC ISO timestamps into Beijing wall time with second or minute precision', () => {
    // 07:20:49 UTC -> 15:20:49 Beijing time (+8 hours)
    expect(formatBeijingDateTime('2026-09-18T07:20:49.000Z')).toBe('2026-09-18 15:20:49');
    expect(formatBeijingDateTime('2026-09-18T07:20:49.000Z', 'minute')).toBe('2026-09-18 15:20');
    // Across day boundary: 18:30:00 UTC on 9-18 -> 02:30:00 on 9-19 in Beijing
    expect(formatBeijingDateTime('2026-09-18T18:30:00.000Z', 'minute')).toBe('2026-09-19 02:30');
    // SQLite format without T / Z
    expect(formatBeijingDateTime('2026-09-18 07:20:49', 'minute')).toBe('2026-09-18 15:20');
    // Empty or invalid input
    expect(formatBeijingDateTime(null)).toBe('');
    expect(formatBeijingDateTime(undefined)).toBe('');
    expect(formatBeijingDateTime('invalid')).toBe('');
  });
});
