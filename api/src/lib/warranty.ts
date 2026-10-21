import type { WarrantyStartRule, WarrantyViewStatus } from '@ruiding/shared';
import { shanghaiToday } from './payment-status';
import { addMonthsToBusinessDate } from '@ruiding/shared';

/** Add calendar months; end-of-month clamps (e.g. Jan 31 + 1 month → Feb 28/29). */
export function addCalendarMonths(startDate: string, months: number): string {
  return addMonthsToBusinessDate(startDate, months);
}

export function resolveWarrantyStartDate(input: {
  rule: WarrantyStartRule;
  specifiedDate: string | null;
  deliveryDate: string | null;
  installDate: string | null;
  acceptanceDate: string | null;
}): string | null {
  switch (input.rule) {
    case 'specified':
      return input.specifiedDate;
    case 'delivery':
      return input.deliveryDate;
    case 'installation':
      return input.installDate ?? input.deliveryDate;
    case 'acceptance':
      return input.acceptanceDate ?? input.installDate ?? input.deliveryDate;
    default:
      return null;
  }
}

export function computeWarrantyUntil(startDate: string, warrantyMonths: number): string {
  if (warrantyMonths <= 0) return startDate;
  return addCalendarMonths(startDate, warrantyMonths);
}

export function deriveWarrantyViewStatus(input: {
  warrantyStartDate: string | null;
  warrantyUntil: string | null;
  lifecycleStatus: string;
  nowIso: string;
  expiringDays?: number;
}): WarrantyViewStatus {
  if (input.lifecycleStatus === 'retired') return 'unknown';
  if (!input.warrantyStartDate && !input.warrantyUntil) return 'not_started';
  if (!input.warrantyUntil) return 'unknown';
  const today = shanghaiToday(input.nowIso);
  if (input.warrantyUntil < today) return 'expired';
  const horizon = addCalendarDays(today, input.expiringDays ?? 30);
  if (input.warrantyUntil <= horizon) return 'expiring';
  if (input.warrantyStartDate && input.warrantyStartDate > today) return 'not_started';
  return 'in_warranty';
}

function addCalendarDays(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}
