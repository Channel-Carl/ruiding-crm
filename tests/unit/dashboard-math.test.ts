import { describe, expect, it } from 'vitest';
import { averageCents, computeDeltaPct } from '../../api/src/lib/dashboard-math';

describe('dashboard-math', () => {
  it('computes basis-point delta and null when previous is zero', () => {
    expect(computeDeltaPct(120, 100)).toBe(2000);
    expect(computeDeltaPct(100, 0)).toBeNull();
  });

  it('averages contract value in integer cents', () => {
    expect(averageCents(1_000_000, 3)).toBe(333_333);
    expect(averageCents(0, 0)).toBeNull();
  });
});
