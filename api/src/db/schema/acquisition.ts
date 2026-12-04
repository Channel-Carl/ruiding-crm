import { sql } from 'drizzle-orm';
import {
  sqliteTable,
  integer,
  text,
  index,
  unique,
  check,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

export const acquisitionRun = sqliteTable(
  'acquisition_run',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    requestId: text('request_id').notNull().unique(),
    origin: text('origin').notNull(),
    retryOf: integer('retry_of').references((): AnySQLiteColumn => acquisitionRun.id),
    methodVersion: text('method_version').notNull(),
    model: text('model').notNull(),
    groupsJson: text('groups_json').notNull(),
    status: text('status').notNull(),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
    error: text('error'),
    summary: text('summary'),
    realValidated: integer('real_validated').notNull().default(0),
    active: integer('active').unique(),
  },
  (t) => [
    check('acquisition_run_origin', sql`${t.origin} IN ('manual','scheduled')`),
    check(
      'acquisition_run_status',
      sql`${t.status} IN ('queued','running','success','partial','failed')`,
    ),
    check('acquisition_run_groups', sql`json_valid(${t.groupsJson})`),
    check('acquisition_run_validation', sql`${t.realValidated} IN (0,1)`),
    check('acquisition_run_active', sql`${t.active}=1 OR ${t.active} IS NULL`),
  ],
);
export const acquisitionTrace = sqliteTable(
  'acquisition_trace',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    runId: integer('run_id')
      .notNull()
      .references(() => acquisitionRun.id),
    groupName: text('group_name').notNull(),
    phase: text('phase').notNull(),
    direction: text('direction').notNull(),
    tool: text('tool').notNull(),
    inputJson: text('input_json').notNull(),
    outputJson: text('output_json').notNull(),
    status: text('status').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('acquisition_trace_run').on(t.runId, t.id),
    check('acquisition_trace_input', sql`json_valid(${t.inputJson})`),
    check('acquisition_trace_output', sql`json_valid(${t.outputJson})`),
    check('acquisition_trace_status', sql`${t.status} IN ('success','failed')`),
  ],
);
export const acquisitionCandidate = sqliteTable(
  'acquisition_candidate',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    identityKey: text('identity_key').notNull().unique(),
    projectKey: text('project_key').notNull(),
    leadKey: text('lead_key'),
    watched: integer('watched', { mode: 'boolean' }).notNull().default(false),
    payloadJson: text('payload_json').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    firstSeenAt: text('first_seen_at').notNull(),
    lastSeenAt: text('last_seen_at').notNull(),
    lastChange: text('last_change').notNull(),
  },
  (t) => [
    index('acquisition_candidate_project').on(t.projectKey),
    check('acquisition_candidate_payload', sql`json_valid(${t.payloadJson})`),
    check('acquisition_candidate_version', sql`${t.rowVersion}>=1`),
    check('acquisition_candidate_watched', sql`${t.watched} IN (0, 1)`),
  ],
);
export const acquisitionObservation = sqliteTable(
  'acquisition_observation',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    runId: integer('run_id')
      .notNull()
      .references(() => acquisitionRun.id),
    candidateId: integer('candidate_id')
      .notNull()
      .references(() => acquisitionCandidate.id),
    groupName: text('group_name').notNull(),
    changeKind: text('change_kind').notNull(),
    payloadJson: text('payload_json').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    unique('acquisition_observation_run_candidate_group').on(t.runId, t.candidateId, t.groupName),
    check('acquisition_observation_payload', sql`json_valid(${t.payloadJson})`),
    check(
      'acquisition_observation_kind',
      sql`${t.changeKind} IN ('new','changed','evidence','unchanged','unverified','not_checked')`,
    ),
  ],
);
export const acquisitionGroup = sqliteTable('acquisition_group', {
  name: text('name').primaryKey(),
  lastAssigned: text('last_assigned'),
  lastComplete: text('last_complete'),
});
export const acquisitionSource = sqliteTable(
  'acquisition_source',
  {
    url: text('url').primaryKey(),
    required: integer('required').notNull().default(0),
    reason: text('reason').notNull(),
    lastSuccess: text('last_success'),
    lastFailure: text('last_failure'),
  },
  (t) => [check('acquisition_source_required', sql`${t.required} IN (0,1)`)],
);
