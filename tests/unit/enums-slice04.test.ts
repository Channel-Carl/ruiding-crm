import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASSET_HISTORY_EVENT_TYPES,
  ASSET_LIFECYCLE_STATUSES,
  ASSET_SOURCE_TYPES,
  CHARGE_TYPES,
  JOB_RUN_STATUSES,
  NOTIFICATION_ENTITY_TYPES,
  NOTIFICATION_TYPES,
  SERVICE_ACTION_TYPES,
  SERVICE_CASE_STATUSES,
  SERVICE_CASE_TYPES,
  TASK_PRIORITIES,
} from '@ruiding/shared';

const migration = readFileSync(
  path.join(process.cwd(), 'migrations', '0004_slice_04_asset_service_notification.sql'),
  'utf8',
);

function tableSection(table: string): string {
  const start = migration.indexOf(`CREATE TABLE ${table} (`);
  if (start === -1) throw new Error(`Table ${table} not found`);
  const next = migration.indexOf('\nCREATE TABLE ', start + 1);
  return migration.slice(start, next === -1 ? undefined : next);
}

function extractInList(section: string, column: string): string[] {
  const match = section.match(new RegExp(`${column}[^\\n]*CHECK \\(${column} IN \\(([\\s\\S]*?)\\)`));
  if (match?.[1]) {
    return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1] ?? '');
  }
  const multiline = section.match(
    new RegExp(`${column}[^\\n]*CHECK \\(${column} IN \\(([\\s\\S]*?)\\)`, 'm'),
  );
  if (multiline?.[1]) {
    return [...multiline[1].matchAll(/'([^']+)'/g)].map((item) => item[1] ?? '');
  }
  const block = section.match(
    new RegExp(`${column}[\\s\\S]*?CHECK \\(${column} IN \\(([\\s\\S]*?)\\)`),
  );
  if (!block?.[1]) {
    const named = section.match(new RegExp(`CHECK \\([\\s\\S]*?${column} IN \\(([\\s\\S]*?)\\)`));
    if (!named?.[1]) throw new Error(`No CHECK IN list for ${column}`);
    return [...named[1].matchAll(/'([^']+)'/g)].map((item) => item[1] ?? '');
  }
  return [...block[1].matchAll(/'([^']+)'/g)].map((item) => item[1] ?? '');
}

function extractMultilineIn(section: string, column: string): string[] {
  const regex = new RegExp(`${column}[\\s\\S]*?IN \\(([\\s\\S]*?)\\)`);
  const match = section.match(regex);
  if (!match?.[1]) throw new Error(`No IN list for ${column}`);
  return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1] ?? '');
}

describe('slice-04 shared enums match SQL CHECK lists', () => {
  it('matches asset source and lifecycle', () => {
    const section = tableSection('asset');
    expect(extractInList(section, 'source_type')).toEqual([...ASSET_SOURCE_TYPES]);
    expect(extractMultilineIn(section, 'lifecycle_status')).toEqual([...ASSET_LIFECYCLE_STATUSES]);
  });

  it('matches asset history event types', () => {
    expect(extractMultilineIn(tableSection('asset_history'), 'event_type')).toEqual([
      ...ASSET_HISTORY_EVENT_TYPES,
    ]);
  });

  it('matches service case type, status, priority and charge type', () => {
    const section = tableSection('service_case');
    expect(extractMultilineIn(section, 'type')).toEqual([...SERVICE_CASE_TYPES]);
    expect(extractInList(section, 'priority')).toEqual([...TASK_PRIORITIES]);
    expect(extractMultilineIn(section, 'status')).toEqual([...SERVICE_CASE_STATUSES]);
    expect(extractInList(section, 'charge_type')).toEqual([...CHARGE_TYPES]);
  });

  it('matches service action types', () => {
    expect(extractMultilineIn(tableSection('service_action'), 'action_type')).toEqual([
      ...SERVICE_ACTION_TYPES,
    ]);
  });

  it('matches notification type and entity type', () => {
    const section = readFileSync(path.join(process.cwd(), 'migrations', '0035_asset_maintenance_plan.sql'), 'utf8');
    expect(extractMultilineIn(section, 'type')).toEqual([...NOTIFICATION_TYPES]);
    expect(extractMultilineIn(section, 'entity_type')).toEqual([...NOTIFICATION_ENTITY_TYPES]);
  });

  it('matches job_run status', () => {
    expect(extractInList(tableSection('job_run'), 'status')).toEqual([...JOB_RUN_STATUSES]);
  });

  it('rebuilds task with service_case_id and five-object CHECK', () => {
    const section = tableSection('task_new');
    expect(section).toContain('service_case_id INTEGER REFERENCES service_case (id) ON DELETE RESTRICT');
    expect(section).toContain('OR service_case_id IS NOT NULL');
  });
});
