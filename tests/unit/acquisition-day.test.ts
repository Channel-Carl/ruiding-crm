import { describe, expect, it } from 'vitest';
import { isUtc8Today } from '../../web/src/modules/acquisition/utils/day';

describe('acquisition UTC+8 day boundary', () => {
  const noonOnNov5 = Date.parse('2026-11-05T04:00:00.000Z');

  it('classifies first-seen time by the UTC+8 calendar day', () => {
    expect(isUtc8Today('2026-11-04T16:00:00.000Z', noonOnNov5)).toBe(true);
    expect(isUtc8Today('2026-11-05T15:59:59.999Z', noonOnNov5)).toBe(true);
    expect(isUtc8Today('2026-11-04T15:59:59.999Z', noonOnNov5)).toBe(false);
    expect(isUtc8Today('2026-11-05T16:00:00.000Z', noonOnNov5)).toBe(false);
  });

  it('rejects invalid timestamps', () => {
    expect(isUtc8Today('not-a-date', noonOnNov5)).toBe(false);
  });
});
