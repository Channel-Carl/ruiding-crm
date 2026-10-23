import { addMonthsToBusinessDate } from './beijing-time';

/** Every round stays anchored to the existing warranty start; reading reminders never advances it. */
export function maintenanceSchedule(
  input: {
    warrantyStartDate: string | null;
    intervalMonths: number | null;
    completedCycles: number;
    enabled: boolean;
    followupStatus: string;
    deferredUntil: string | null;
  },
  today: string,
  reminderDays = 30,
) {
  const nextDueDate =
    input.warrantyStartDate && input.intervalMonths !== null
      ? addMonthsToBusinessDate(
          input.warrantyStartDate,
          input.intervalMonths * (input.completedCycles + 1),
        )
      : null;
  const paused =
    !input.enabled ||
    input.followupStatus === 'not_needed' ||
    (input.followupStatus === 'deferred' && (!input.deferredUntil || input.deferredUntil > today));
  const horizon = new Date(Date.parse(`${today}T00:00:00Z`) + reminderDays * 86400000)
    .toISOString()
    .slice(0, 10);
  const status = !nextDueDate
    ? 'unconfigured'
    : paused
      ? 'paused'
      : nextDueDate < today
        ? 'overdue'
        : nextDueDate <= horizon
          ? 'due'
          : 'upcoming';
  return { nextDueDate, scheduleStatus: status } as {
    nextDueDate: string | null;
    scheduleStatus: 'unconfigured' | 'paused' | 'upcoming' | 'due' | 'overdue';
  };
}
