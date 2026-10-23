import { describe, expect, it } from 'vitest';
import { contributionPeriods } from '../../api/src/lib/contribution-periods';

describe('report period aggregation preserves precise amounts and unknown costs', () => {
  const points = [
    {
      month: '2026-01',
      salesCents: 100,
      procurementCostCents: 20,
      marginCents: 80,
      marginRatePct: 80,
    },
    {
      month: '2026-02',
      salesCents: 300,
      procurementCostCents: 240,
      marginCents: 60,
      marginRatePct: 20,
    },
    {
      month: '2026-04',
      salesCents: 250,
      procurementCostCents: null,
      marginCents: null,
      marginRatePct: null,
    },
    {
      month: '2027-01',
      salesCents: 0,
      procurementCostCents: 0,
      marginCents: 0,
      marginRatePct: null,
    },
  ];
  it('keeps month detail unchanged and recomputes weighted quarterly ratios', () => {
    expect(contributionPeriods(points, 'month')).toBe(points);
    const result = contributionPeriods(points, 'quarter');
    expect(result[0]).toEqual({
      month: '2026-Q1',
      salesCents: 400,
      procurementCostCents: 260,
      marginCents: 140,
      marginRatePct: 35,
    });
    expect(result[1]).toEqual({
      month: '2026-Q2',
      salesCents: 250,
      procurementCostCents: null,
      marginCents: null,
      marginRatePct: null,
    });
    expect(result[2]!.month).toBe('2027-Q1');
  });
  it('does not turn missing yearly costs into zero or average ratios', () => {
    const result = contributionPeriods(points, 'year');
    expect(result[0]).toEqual({
      month: '2026',
      salesCents: 650,
      procurementCostCents: null,
      marginCents: null,
      marginRatePct: null,
    });
    expect(result[1]!.marginRatePct).toBeNull();
    expect(points[0]!.month).toBe('2026-01');
  });
});
