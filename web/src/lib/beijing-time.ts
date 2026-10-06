import { beijingDayStartUtc, beijingToday, formatBeijingDateTime } from '@ruiding/shared';

/** Compact timeline display; day labels use the same Beijing clock as the timestamp. */
export function formatBeijingRelativeTime(value: string, now = new Date().toISOString()): string {
  const formatted = formatBeijingDateTime(value, 'minute');
  if (!formatted) return '';
  const date = formatted.slice(0, 10);
  const time = formatted.slice(11);
  const today = beijingToday(now);
  const yesterday = beijingToday(new Date(Date.parse(beijingDayStartUtc(today)) - 1).toISOString());
  if (date === today) return `今天 ${time}`;
  if (date === yesterday) return `昨天 ${time}`;
  return formatted.slice(5);
}

export {
  addMonthsToBusinessDate,
  beijingBusinessDateRangeToUtcBounds,
  beijingCalendarDate,
  beijingDateTimeInput,
  beijingDayBoundsFromUtc,
  beijingDayEndExclusiveUtc,
  beijingDayStartUtc,
  beijingInputToUtc,
  beijingToday,
  compareBusinessDates,
  formatBeijingDateTime,
  isSameBeijingDay,
} from '@ruiding/shared';
