import { beijingToday as beijingTodayFromLib } from '@ruiding/shared';

/** Today's Shanghai calendar date for a UTC timestamp. */
export function shanghaiToday(nowIso: string): string {
  return beijingTodayFromLib(nowIso);
}
