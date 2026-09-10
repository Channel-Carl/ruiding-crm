import { describe, expect, it } from 'vitest';
import { weightedAmountCents } from '@ruiding/shared';
import {
  isMissingNextAction,
  shanghaiCalendarDays,
  sumLineAmounts,
} from '../../api/src/lib/opportunity-math';

const T0 = '2026-08-01T00:00:00.000Z';

describe('opportunity math (2C04/2C06)', () => {
  it('sums product lines with safe integers including zero and large amounts', () => {
    expect(sumLineAmounts([{ quantity: 2, unitPriceCents: 260000 }])).toBe(520000);
    expect(sumLineAmounts([])).toBe(0);
    expect(sumLineAmounts([{ quantity: 1, unitPriceCents: 0 }, { quantity: 3, unitPriceCents: 1 }])).toBe(3);
    const big = Number.MAX_SAFE_INTEGER;
    expect(() => sumLineAmounts([{ quantity: big, unitPriceCents: big }])).toThrow('amount overflow');
  });

  it('rounds weighted amount once after accumulation', () => {
    expect(weightedAmountCents(1240000 * 95)).toBe(1178000);
    expect(weightedAmountCents(12345)).toBe(Math.round(12345 / 100));
    expect(weightedAmountCents(50)).toBe(Math.round(50 / 100));
  });

  it('measures Asia/Shanghai calendar-day differences across UTC day boundaries', () => {
    // 2026-08-01T16:30Z is already Aug 2 in Shanghai.
    expect(shanghaiCalendarDays(T0, '2026-08-01T16:30:00.000Z')).toBe(1);
    expect(shanghaiCalendarDays(T0, '2026-08-31T15:59:59.000Z')).toBe(30);
    expect(shanghaiCalendarDays('2026-08-02T00:00:00.000Z', T0)).toBe(-1);
  });

  it('flags missing next action only when summary or date is absent', () => {
    expect(isMissingNextAction(null, '2026-09-01')).toBe(true);
    expect(isMissingNextAction('', '2026-09-01')).toBe(true);
    expect(isMissingNextAction('打电话', null)).toBe(true);
    expect(isMissingNextAction('打电话', '2026-09-01')).toBe(false);
  });
});
