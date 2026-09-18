const TIME_ZONE = 'Asia/Shanghai';
const DAY_MS = 86_400_000;

function parseUtcDate(value: string): Date {
  let str = value.trim();
  if (str.includes(' ') && !str.includes('T')) {
    str = str.replace(' ', 'T');
  }
  if (!str.endsWith('Z') && !/[+-]\d{2}(:\d{2})?$/.test(str)) {
    str = `${str}Z`;
  }
  return new Date(str);
}

/** Beijing calendar date (YYYY-MM-DD) for a UTC ISO timestamp. */
export function beijingCalendarDate(utcIso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(parseUtcDate(utcIso));
}

/** Today's Beijing calendar date for a UTC instant (defaults to now). */
export function beijingToday(utcIso = new Date().toISOString()): string {
  return beijingCalendarDate(utcIso);
}

/** Format a UTC instant for Beijing datetime display (`YYYY-MM-DD HH:mm:ss` or `YYYY-MM-DD HH:mm`). */
export function formatBeijingDateTime(
  utcIso: string | null | undefined,
  precision: 'minute' | 'second' = 'second',
): string {
  if (!utcIso) return '';
  const date = parseUtcDate(utcIso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: precision === 'second' ? '2-digit' : undefined,
    hourCycle: 'h23',
  }).format(date);
}

/** UTC instant for the start of a Beijing business date (inclusive). */
export function beijingDayStartUtc(businessDate: string): string {
  return new Date(`${businessDate}T00:00:00+08:00`).toISOString();
}

/** UTC instant for the start of the next Beijing day (exclusive upper bound). */
export function beijingDayEndExclusiveUtc(businessDate: string): string {
  return new Date(Date.parse(beijingDayStartUtc(businessDate)) + DAY_MS).toISOString();
}

/** Beijing-day UTC bounds `[startUtc, endUtc)` for a UTC instant. */
export function beijingDayBoundsFromUtc(utcIso: string): { startUtc: string; endUtc: string } {
  const date = beijingCalendarDate(utcIso);
  return {
    startUtc: beijingDayStartUtc(date),
    endUtc: beijingDayEndExclusiveUtc(date),
  };
}

/** Convert an inclusive Beijing date range to UTC bounds `[fromUtc, toUtcExclusive)`. */
export function beijingBusinessDateRangeToUtcBounds(
  from: string,
  to: string,
): { fromUtc: string; toUtcExclusive: string } {
  return {
    fromUtc: beijingDayStartUtc(from),
    toUtcExclusive: beijingDayEndExclusiveUtc(to),
  };
}

export function isSameBeijingDay(utcA: string, utcB: string): boolean {
  return beijingCalendarDate(utcA) === beijingCalendarDate(utcB);
}

export function compareBusinessDates(a: string, b: string): number {
  return a.localeCompare(b);
}

/** Add calendar months on business dates without timezone drift. */
export function addMonthsToBusinessDate(businessDate: string, months: number): string {
  const parts = businessDate.split('-').map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  const total = year * 12 + (month - 1) + months;
  const newYear = Math.floor(total / 12);
  const newMonth = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(newYear, newMonth, 0)).getUTCDate();
  const newDay = Math.min(day, lastDay);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(newYear)}-${pad(newMonth)}-${pad(newDay)}`;
}

/** Format a UTC instant for Beijing datetime inputs (`YYYY-MM-DDTHH:mm:ss`). */
export function beijingDateTimeInput(utcIso: string): string {
  const formatted = new Intl.DateTimeFormat('sv-SE', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(utcIso));
  return formatted.replace(' ', 'T');
}

/** Parse a Beijing datetime input into UTC ISO (null when empty). */
export function beijingInputToUtc(value: string | null): string | null {
  return value ? new Date(`${value}+08:00`).toISOString() : null;
}
