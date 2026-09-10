import { describe, expect, it } from 'vitest';
import {
  serviceScheduleDisplay,
  serviceScheduleInput,
  serviceScheduleUtc,
} from '../../web/src/lib/service-schedule';

describe('service appointments use Beijing time', () => {
  it('shows the same wall time in display and edit mode and preserves it on resave', () => {
    const stored = '2026-09-17T01:00:00.000Z';
    expect(serviceScheduleDisplay(stored)).toBe('2026-09-17 09:00');
    expect(serviceScheduleInput(stored)).toBe('2026-09-17T09:00:00');
    expect(serviceScheduleUtc(serviceScheduleInput(stored))).toBe(stored);
    expect(serviceScheduleUtc('2026-09-18T14:30:00')).toBe('2026-09-18T06:30:00.000Z');
  });

  it('handles midnight across year boundaries and an empty appointment', () => {
    expect(serviceScheduleDisplay('2026-12-31T16:00:00.000Z')).toBe('2027-01-01 00:00');
    expect(serviceScheduleUtc('2027-01-01T00:00:00')).toBe('2026-12-31T16:00:00.000Z');
    expect(serviceScheduleDisplay(null)).toBe('未填写');
    expect(serviceScheduleInput(null)).toBe('');
    expect(serviceScheduleUtc('')).toBeNull();
    expect(serviceScheduleUtc(null)).toBeNull();
  });
});
