/**
 * Calendar-day difference between two UTC timestamps measured on the
 * Asia/Shanghai (UTC+8) calendar, matching the frozen business rule.
 */
export function shanghaiCalendarDays(fromIso: string, toIso: string): number {
  const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
  const fromDay = Math.floor((Date.parse(fromIso) + SHANGHAI_OFFSET_MS) / 86_400_000);
  const toDay = Math.floor((Date.parse(toIso) + SHANGHAI_OFFSET_MS) / 86_400_000);
  return toDay - fromDay;
}

export function isMissingNextAction(nextActionSummary: string | null, nextActionDueDate: string | null): boolean {
  return nextActionSummary === null || nextActionSummary.trim() === '' || nextActionDueDate === null;
}

/** Safe integer sum of quantity × unit price rows. Throws when the result exceeds a safe integer. */
export function sumLineAmounts(rows: Array<{ quantity: number; unitPriceCents: number }>): number {
  let total = 0;
  for (const row of rows) {
    const line = row.quantity * row.unitPriceCents;
    if (!Number.isSafeInteger(line)) {
      throw new Error('amount overflow');
    }
    total += line;
    if (!Number.isSafeInteger(total)) {
      throw new Error('amount overflow');
    }
  }
  return total;
}
