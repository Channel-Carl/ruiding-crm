import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STALE_DAYS_BY_STAGE,
  weightedAmountCents,
} from '@ruiding/shared';
import {
  computeOpportunityHealth,
  isMissingNextAction,
  parseStaleDaysConfig,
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

  it('classifies health with blocker priority and threshold boundaries', () => {
    const base = {
      stage: 'solution_proposed' as const,
      lastMeaningfulActivityAt: null as string | null,
      createdAt: T0,
      now: T0,
      staleDaysByStage: DEFAULT_STALE_DAYS_BY_STAGE,
    };
    // blocked wins over everything
    expect(computeOpportunityHealth({ ...base, currentBlocker: '等待客户' }).health).toBe('blocked');
    // healthy at day 0
    expect(computeOpportunityHealth({ ...base, currentBlocker: null }).health).toBe('healthy');
    // attention at exactly 80% of 21 days (17 days)
    const attention = computeOpportunityHealth({
      ...base,
      currentBlocker: null,
      now: '2026-08-18T00:00:00.000Z',
    });
    expect(attention.health).toBe('attention');
    expect(attention.staleDays).toBe(17);
    // stale only after strictly exceeding 21 days (22 calendar days)
    const stale = computeOpportunityHealth({
      ...base,
      currentBlocker: null,
      now: '2026-08-23T12:00:00.000Z',
    });
    expect(stale.health).toBe('stale');
    // falls back to createdAt when no meaningful activity exists
    expect(
      computeOpportunityHealth({
        ...base,
        lastMeaningfulActivityAt: '2026-07-25T00:00:00.000Z',
        now: '2026-08-22T00:00:00.000Z',
        staleDaysByStage: { ...DEFAULT_STALE_DAYS_BY_STAGE, solution_proposed: 21 },
      }).staleDays,
    ).toBe(shanghaiCalendarDays('2026-07-25T00:00:00.000Z', '2026-08-22T00:00:00.000Z'));
  });

  it('parses admin stale config with frozen fallback on bad JSON', () => {
    expect(parseStaleDaysConfig(null)).toEqual(DEFAULT_STALE_DAYS_BY_STAGE);
    expect(parseStaleDaysConfig('not json')).toEqual(DEFAULT_STALE_DAYS_BY_STAGE);
    expect(parseStaleDaysConfig('{"lead":45,"bogus":7,"commercial":-3}')['lead']).toBe(45);
    expect(parseStaleDaysConfig('{"commercial":60}')['commercial']).toBe(60);
    expect(parseStaleDaysConfig('{"lead":"x"}')['lead']).toBe(DEFAULT_STALE_DAYS_BY_STAGE['lead']);
  });

  it('flags missing next action only when summary or date is absent', () => {
    expect(isMissingNextAction(null, '2026-09-01')).toBe(true);
    expect(isMissingNextAction('', '2026-09-01')).toBe(true);
    expect(isMissingNextAction('打电话', null)).toBe(true);
    expect(isMissingNextAction('打电话', '2026-09-01')).toBe(false);
  });
});
