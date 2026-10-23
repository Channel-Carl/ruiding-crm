import { beijingToday } from '@ruiding/shared';
import { effectiveParameters } from '../stores/business-parameters';
export function defaultReportRange(
  period = String(effectiveParameters['display.default_period']),
): [string, string] {
  const today = beijingToday();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (period === 'month') return [`${today.slice(0, 7)}-01`, today];
  if (period === 'quarter')
    return [`${year}-${String(Math.floor((month - 1) / 3) * 3 + 1).padStart(2, '0')}-01`, today];
  if (period === 'year') return [`${year}-01-01`, today];
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() - 12);
  start.setUTCDate(start.getUTCDate() + 1);
  return [start.toISOString().slice(0, 10), today];
}
