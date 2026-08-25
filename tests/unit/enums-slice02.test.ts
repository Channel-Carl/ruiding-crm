import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_TYPES,
  COMPETITOR_STATUSES,
  DEFAULT_STALE_DAYS_BY_STAGE,
  INFLUENCE_LEVELS,
  isBackwardStageMove,
  isBusinessDate,
  isLargeStageJump,
  isUtcDateTime,
  NEED_BUDGET_STATUSES,
  NEED_FULFILLMENT_RESULTS,
  NEED_PROCUREMENT_METHODS,
  NEED_STATUSES,
  OPPORTUNITY_LOST_REASONS,
  OPPORTUNITY_OUTCOMES,
  OPPORTUNITY_PARAMETER_INFLUENCE,
  OPPORTUNITY_SOURCES,
  OPPORTUNITY_STAGES,
  RESEARCH_PROJECT_STATUSES,
  RESEARCH_PROJECT_TYPES,
  STAGE_DEFAULT_PROBABILITY,
  STAKEHOLDER_ATTITUDES,
  STAKEHOLDER_ROLES,
  TASK_PRIORITIES,
  TASK_STATUSES,
} from '@ruiding/shared';

const migration = readFileSync(
  path.join(process.cwd(), 'migrations', '0002_slice_02_sales_core.sql'),
  'utf8',
);

function tableSection(table: string): string {
  const start = migration.indexOf(`CREATE TABLE ${table} (`);
  if (start === -1) {
    throw new Error(`Table ${table} not found in migration`);
  }
  const next = migration.indexOf('\nCREATE TABLE ', start + 1);
  return migration.slice(start, next === -1 ? undefined : next);
}

function extractInList(section: string, column: string): string[] {
  const match = section.match(
    new RegExp(`${column}[^\\n]*CHECK \\(${column} IN \\(([\\s\\S]*?)\\)`),
  );
  if (!match?.[1]) {
    throw new Error(`Unable to find CHECK IN list for ${column}`);
  }
  return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1] ?? '');
}

describe('slice-02 shared enums match SQL CHECK lists', () => {
  it('matches research project type and status', () => {
    const section = tableSection('research_project');
    expect(extractInList(section, 'project_type')).toEqual([...RESEARCH_PROJECT_TYPES]);
    expect(extractInList(section, 'status')).toEqual([...RESEARCH_PROJECT_STATUSES]);
  });

  it('matches procurement need enums', () => {
    const section = tableSection('procurement_need');
    expect(extractInList(section, 'budget_status')).toEqual([...NEED_BUDGET_STATUSES]);
    expect(extractInList(section, 'procurement_method')).toEqual([...NEED_PROCUREMENT_METHODS]);
    expect(extractInList(section, 'status')).toEqual([...NEED_STATUSES]);
    expect(extractInList(section, 'fulfillment_result')).toEqual([...NEED_FULFILLMENT_RESULTS]);
  });

  it('matches opportunity enums', () => {
    const section = tableSection('opportunity');
    expect(extractInList(section, 'status')).toEqual([...OPPORTUNITY_OUTCOMES]);
    expect(extractInList(section, 'stage')).toEqual([...OPPORTUNITY_STAGES]);
    expect(extractInList(section, 'parameter_influence')).toEqual([
      ...OPPORTUNITY_PARAMETER_INFLUENCE,
    ]);
    expect(extractInList(section, 'lost_reason')).toEqual([...OPPORTUNITY_LOST_REASONS]);
    expect(extractInList(section, 'source')).toEqual([...OPPORTUNITY_SOURCES]);
  });

  it('matches stakeholder and competitor enums', () => {
    const stakeholder = tableSection('opportunity_stakeholder');
    expect(extractInList(stakeholder, 'role')).toEqual([...STAKEHOLDER_ROLES]);
    expect(extractInList(stakeholder, 'influence_level')).toEqual([...INFLUENCE_LEVELS]);
    expect(extractInList(stakeholder, 'attitude')).toEqual([...STAKEHOLDER_ATTITUDES]);
    const competitor = tableSection('opportunity_competitor');
    expect(extractInList(competitor, 'status')).toEqual([...COMPETITOR_STATUSES]);
  });

  it('matches stage history and work enums', () => {
    const history = tableSection('opportunity_stage_history');
    expect(extractInList(history, 'to_stage')).toEqual([...OPPORTUNITY_STAGES]);
    const activity = tableSection('activity');
    expect(extractInList(activity, 'type')).toEqual([...ACTIVITY_TYPES]);
    const task = tableSection('task');
    expect(extractInList(task, 'priority')).toEqual([...TASK_PRIORITIES]);
    expect(extractInList(task, 'status')).toEqual([...TASK_STATUSES]);
  });
});

describe('stage probability defaults match the frozen task pack', () => {
  it('uses the frozen default probabilities per stage', () => {
    expect(STAGE_DEFAULT_PROBABILITY).toEqual({
      lead: 5,
      need_confirmed: 15,
      project_formed: 25,
      budget_confirmed: 45,
      solution_proposed: 60,
      spec_aligned: 75,
      procurement: 85,
      commercial: 95,
    });
  });

  it('uses the frozen stale thresholds by stage group', () => {
    expect(DEFAULT_STALE_DAYS_BY_STAGE).toEqual({
      lead: 30,
      need_confirmed: 30,
      project_formed: 45,
      budget_confirmed: 45,
      solution_proposed: 21,
      spec_aligned: 21,
      procurement: 21,
      commercial: 21,
    });
  });

  it('flags backward moves and jumps of two or more stages', () => {
    expect(isLargeStageJump('lead', 'need_confirmed')).toBe(false);
    expect(isLargeStageJump('need_confirmed', 'budget_confirmed')).toBe(true);
    expect(isLargeStageJump('solution_proposed', 'spec_aligned')).toBe(false);
    expect(isBackwardStageMove('need_confirmed', 'lead')).toBe(true);
    expect(isBackwardStageMove('lead', 'need_confirmed')).toBe(false);
  });
});

describe('business date and UTC datetime primitives', () => {
  it('validates business dates strictly', () => {
    expect(isBusinessDate('2026-08-25')).toBe(true);
    expect(isBusinessDate('2024-02-29')).toBe(true);
    expect(isBusinessDate('2023-02-29')).toBe(false);
    expect(isBusinessDate('2026-8-5')).toBe(false);
    expect(isBusinessDate('2026-08-25T00:00:00Z')).toBe(false);
    expect(isBusinessDate('2026-13-01')).toBe(false);
  });

  it('validates RFC3339 UTC datetimes', () => {
    expect(isUtcDateTime('2026-08-25T09:30:00Z')).toBe(true);
    expect(isUtcDateTime('2026-08-25T09:30:00.123Z')).toBe(true);
    expect(isUtcDateTime('2026-08-25 09:30:00')).toBe(false);
    expect(isUtcDateTime('2026-08-25T09:30:00+08:00')).toBe(false);
    expect(isUtcDateTime('not-a-date')).toBe(false);
  });
});
