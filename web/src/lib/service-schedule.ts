import { beijingDateTimeInput, beijingInputToUtc } from '@ruiding/shared';

/** Date pickers hold Beijing wall time; API timestamps remain UTC. */
export function serviceScheduleInput(value: string | null): string {
  return value ? beijingDateTimeInput(value) : '';
}

export function serviceScheduleDisplay(value: string | null): string {
  return value ? serviceScheduleInput(value).replace('T', ' ').slice(0, 16) : '未填写';
}

export function serviceScheduleUtc(value: string | null): string | null {
  return beijingInputToUtc(value);
}
