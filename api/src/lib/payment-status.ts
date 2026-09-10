import type { InstallmentViewStatus } from '@ruiding/shared';
import { beijingToday as beijingTodayFromLib } from '@ruiding/shared';

export interface InstallmentDerivedInput {
  dueDate: string; // YYYY-MM-DD (business date)
  amountCents: number;
  receivedCents: number; // effective receipts (non-void, non-reversed originals)
  cancelled: boolean;
  todayShanghai: string; // YYYY-MM-DD
}

export interface InstallmentDerived {
  status: InstallmentViewStatus;
  outstandingCents: number;
  overdueDays: number;
}

/**
 * Frozen installment view statuses (slice-3 task pack §5.2):
 * - paid      : effective received >= plan
 * - partial   : 0 < received < plan
 * - overdue   : received == 0 and today > due
 * - due       : received == 0 and today == due
 * - upcoming  : otherwise
 */
export function deriveInstallmentStatus(input: InstallmentDerivedInput): InstallmentDerived {
  const outstandingCents = Math.max(0, input.amountCents - input.receivedCents);
  if (input.cancelled) {
    return { status: 'upcoming', outstandingCents: input.amountCents, overdueDays: 0 };
  }
  if (input.receivedCents >= input.amountCents) {
    return { status: 'paid', outstandingCents: 0, overdueDays: 0 };
  }
  const dayDiff = businessDayDiff(input.dueDate, input.todayShanghai); // >0 when overdue
  if (input.receivedCents === 0 && dayDiff > 0) {
    return { status: 'overdue', outstandingCents, overdueDays: dayDiff };
  }
  if (input.receivedCents === 0 && dayDiff === 0) {
    return { status: 'due', outstandingCents, overdueDays: 0 };
  }
  return { status: 'partial', outstandingCents, overdueDays: 0 };
}

/** Calendar-day difference between two business dates (a - b). */
export function businessDayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

/** Today's Shanghai calendar date for a UTC timestamp. */
export function shanghaiToday(nowIso: string): string {
  return beijingTodayFromLib(nowIso);
}
