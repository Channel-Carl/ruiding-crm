import { describe, expect, it } from 'vitest';
import {
  addCalendarMonths,
  computeWarrantyUntil,
  deriveWarrantyViewStatus,
} from '../../api/src/lib/warranty';

describe('warranty helpers (4B07)', () => {
  it('adds calendar months with end-of-month clamping', () => {
    expect(addCalendarMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addCalendarMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addCalendarMonths('2026-03-31', 1)).toBe('2026-04-30');
    expect(addCalendarMonths('2026-01-15', 12)).toBe('2027-01-15');
  });

  it('computes warranty until from start date and month count', () => {
    expect(computeWarrantyUntil('2026-01-31', 12)).toBe('2027-01-31');
    expect(computeWarrantyUntil('2026-01-31', 0)).toBe('2026-01-31');
    expect(computeWarrantyUntil('2026-01-31', -1)).toBe('2026-01-31');
  });

  it('derives warranty view status across lifecycle and date boundaries', () => {
    const now = '2026-08-15T00:00:00.000Z'; // Shanghai 2026-08-15

    expect(
      deriveWarrantyViewStatus({
        warrantyStartDate: null,
        warrantyUntil: null,
        lifecycleStatus: 'active',
        nowIso: now,
      }),
    ).toBe('not_started');

    expect(
      deriveWarrantyViewStatus({
        warrantyStartDate: '2026-09-01',
        warrantyUntil: '2027-09-01',
        lifecycleStatus: 'active',
        nowIso: now,
      }),
    ).toBe('not_started');

    expect(
      deriveWarrantyViewStatus({
        warrantyStartDate: '2026-01-01',
        warrantyUntil: '2027-01-01',
        lifecycleStatus: 'active',
        nowIso: now,
      }),
    ).toBe('in_warranty');

    expect(
      deriveWarrantyViewStatus({
        warrantyStartDate: '2026-01-01',
        warrantyUntil: '2026-09-10',
        lifecycleStatus: 'active',
        nowIso: now,
        expiringDays: 30,
      }),
    ).toBe('expiring');

    expect(
      deriveWarrantyViewStatus({
        warrantyStartDate: '2025-01-01',
        warrantyUntil: '2026-08-01',
        lifecycleStatus: 'active',
        nowIso: now,
      }),
    ).toBe('expired');

    expect(
      deriveWarrantyViewStatus({
        warrantyStartDate: '2026-01-01',
        warrantyUntil: '2027-01-01',
        lifecycleStatus: 'retired',
        nowIso: now,
      }),
    ).toBe('unknown');
  });

  it('treats month-end warranty boundaries consistently in Shanghai calendar', () => {
    const janEndInstall = '2026-01-31T16:00:00.000Z'; // still Jan 31 in Shanghai
    const until = computeWarrantyUntil('2026-01-31', 1);
    expect(until).toBe('2026-02-28');
    expect(
      deriveWarrantyViewStatus({
        warrantyStartDate: '2026-01-31',
        warrantyUntil: until,
        lifecycleStatus: 'active',
        nowIso: janEndInstall,
        expiringDays: 30,
      }),
    ).toBe('expiring');
  });
});
