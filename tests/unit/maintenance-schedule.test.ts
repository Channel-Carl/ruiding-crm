import { describe, expect, it } from 'vitest';
import { maintenanceSchedule } from '@ruiding/shared';
import { computeWarrantyUntil } from '../../api/src/lib/warranty';

const base = {
  warrantyStartDate: '2026-01-31',
  intervalMonths: 1,
  completedCycles: 0,
  enabled: true,
  followupStatus: 'pending',
  deferredUntil: null,
};
describe('optional maintenance schedules', () => {
  it('shares warranty month-end calculation and keeps later rounds anchored', () => {
    expect(maintenanceSchedule(base, '2026-02-01').nextDueDate).toBe(
      computeWarrantyUntil('2026-01-31', 1),
    );
    expect(maintenanceSchedule({ ...base, completedCycles: 1 }, '2026-02-28').nextDueDate).toBe(
      '2026-03-31',
    );
  });
  it('leaves unknown dates or periods unconfigured', () => {
    expect(
      maintenanceSchedule({ ...base, intervalMonths: null }, '2026-02-01').scheduleStatus,
    ).toBe('unconfigured');
    expect(
      maintenanceSchedule({ ...base, warrantyStartDate: null }, '2026-02-01').nextDueDate,
    ).toBeNull();
  });
  it('reminds exactly 30 days before and retains overdue rounds until confirmed', () => {
    expect(maintenanceSchedule(base, '2026-01-28').scheduleStatus).toBe('upcoming');
    expect(maintenanceSchedule(base, '2026-01-29').scheduleStatus).toBe('due');
    expect(maintenanceSchedule(base, '2026-02-28').scheduleStatus).toBe('due');
    expect(maintenanceSchedule(base, '2026-03-01').scheduleStatus).toBe('overdue');
  });
  it('supports optional follow-up without advancing a round', () => {
    expect(
      maintenanceSchedule({ ...base, followupStatus: 'contacted' }, '2026-03-01').scheduleStatus,
    ).toBe('overdue');
    for (const fields of [
      { enabled: false },
      { followupStatus: 'not_needed' },
      { followupStatus: 'deferred' },
      { followupStatus: 'deferred', deferredUntil: '2026-03-02' },
    ])
      expect(maintenanceSchedule({ ...base, ...fields }, '2026-03-01').scheduleStatus).toBe(
        'paused',
      );
    expect(
      maintenanceSchedule(
        { ...base, followupStatus: 'deferred', deferredUntil: '2026-03-01' },
        '2026-03-01',
      ).scheduleStatus,
    ).toBe('overdue');
  });
});
