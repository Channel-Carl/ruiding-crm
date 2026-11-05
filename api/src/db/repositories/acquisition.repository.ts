import type { AcquisitionCandidate, AcquisitionRun, AcquisitionTrace } from '@ruiding/shared';
import {
  auditStatement,
  guardedAuditStatement,
  type AuditSource,
} from '../transaction/audit-and-settings';

export class AcquisitionRepository {
  constructor(readonly db: D1Database) {}
  async runs() {
    const r = await this.db
      .prepare(
        `SELECT id, request_id AS requestId, origin, retry_of AS retryOf, method_version AS methodVersion,
      model, groups_json AS groupsJson,status,started_at AS startedAt,finished_at AS finishedAt,error,summary
      FROM acquisition_run ORDER BY id DESC LIMIT 30`,
      )
      .all<AcquisitionRun & { groupsJson: string }>();
    return r.results.map(({ groupsJson, ...row }) => ({
      ...row,
      groups: JSON.parse(groupsJson) as string[],
    }));
  }
  async run(id: number) {
    const row = await this.db
      .prepare(
        `SELECT id,request_id AS requestId,origin,retry_of AS retryOf,method_version AS methodVersion,
      model,groups_json AS groupsJson,status,started_at AS startedAt,finished_at AS finishedAt,error,summary
      FROM acquisition_run WHERE id=?`,
      )
      .bind(id)
      .first<AcquisitionRun & { groupsJson: string }>();
    if (!row) return undefined;
    const { groupsJson, ...rest } = row;
    return { ...rest, groups: JSON.parse(groupsJson) as string[] };
  }
  async traces(runId: number) {
    const r = await this.db
      .prepare(
        `SELECT id,run_id AS runId,group_name AS groupName,phase,direction,tool,input_json AS inputJson,
      output_json AS outputJson,status,created_at AS createdAt FROM acquisition_trace WHERE run_id=? ORDER BY id`,
      )
      .bind(runId)
      .all<
        Omit<AcquisitionTrace, 'input' | 'output'> & { inputJson: string; outputJson: string }
      >();
    return r.results.map(
      ({ inputJson, outputJson, ...row }) =>
        ({
          ...row,
          input: JSON.parse(inputJson),
          output: JSON.parse(outputJson),
        }) as AcquisitionTrace,
    );
  }
  async list(page: number, pageSize: number, runId?: number) {
    const filter = runId
      ? " WHERE EXISTS (SELECT 1 FROM acquisition_observation o WHERE o.candidate_id=c.id AND o.run_id=? AND o.change_kind<>'not_checked')"
      : '';
    const change = runId
      ? `(SELECT change_kind FROM acquisition_observation o WHERE o.candidate_id=c.id AND o.run_id=? ORDER BY CASE change_kind WHEN 'new' THEN 0 WHEN 'changed' THEN 1 WHEN 'evidence' THEN 2 ELSE 3 END,id DESC LIMIT 1)`
      : 'c.last_change';
    const rows = await this.db
      .prepare(
        `SELECT c.id,c.project_key AS projectKey,c.payload_json AS payloadJson,c.row_version AS rowVersion,c.first_seen_at AS firstSeenAt,c.last_seen_at AS lastSeenAt,${change} AS lastChange
      FROM acquisition_candidate c${filter} ORDER BY c.last_seen_at DESC,c.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...(runId ? [runId, runId] : []), pageSize, (page - 1) * pageSize)
      .all();
    const count = await this.db
      .prepare(
        `SELECT COUNT(*) AS total,COUNT(DISTINCT project_key) AS projects FROM acquisition_candidate c${filter}`,
      )
      .bind(...(runId ? [runId] : []))
      .first<{ total: number; projects: number }>();
    return {
      items: rows.results.map(({ payloadJson, ...r }) => ({
        ...r,
        payload: JSON.parse(String(payloadJson)),
      })),
      ...count,
      page,
      pageSize,
    };
  }
  async history(id: number) {
    return (
      await this.db
        .prepare(
          `SELECT o.id,o.run_id AS runId,o.change_kind AS changeKind,o.created_at AS createdAt,o.payload_json AS payloadJson
      FROM acquisition_observation o WHERE candidate_id=? ORDER BY o.id DESC LIMIT 100`,
        )
        .bind(id)
        .all()
    ).results.map(({ payloadJson, ...r }) => ({ ...r, payload: JSON.parse(String(payloadJson)) }));
  }
  async candidate(key: string) {
    return this.db
      .prepare(
        'SELECT id,payload_json AS payloadJson,row_version AS rowVersion FROM acquisition_candidate WHERE identity_key=?',
      )
      .bind(key)
      .first<{ id: number; payloadJson: string; rowVersion: number }>();
  }
  async byId(id: number) {
    return this.db
      .prepare(
        'SELECT id,payload_json AS payloadJson,project_key AS projectKey FROM acquisition_candidate WHERE id=?',
      )
      .bind(id)
      .first<{ id: number; payloadJson: string; projectKey: string }>();
  }
  saveStatements(
    input: {
      key: string;
      projectKey: string;
      payload: AcquisitionCandidate;
      runId: number;
      group: string;
      kind: string;
      old: { rowVersion: number } | null;
    },
    source: AuditSource,
  ) {
    const now = source.createdAt,
      json = JSON.stringify(input.payload);
    const guard = input.old
      ? {
          sql: '(SELECT row_version FROM acquisition_candidate WHERE identity_key=?)=?',
          params: [input.key, input.old.rowVersion],
        }
      : null;
    const audit = auditStatement({
      ...source,
      action: 'acquisition.observe',
      entityType: 'acquisition_run',
      entityId: input.runId,
      after: { identityKey: input.key, change: input.kind },
    });
    const statements: D1PreparedStatement[] = [];
    if (guard) {
      // Reuse the existing guarded audit path so concurrent changes roll back the entire batch.
      const a = guardedAuditStatement({
        ...source,
        action: 'acquisition.observe',
        entityType: 'acquisition_run',
        entityId: input.runId,
        after: { identityKey: input.key, change: input.kind },
        guards: [],
        requireCondition: guard,
      });
      statements.push(this.db.prepare(a.sql).bind(...a.params));
      statements.push(
        this.db
          .prepare(
            `UPDATE acquisition_candidate SET payload_json=?,row_version=row_version+1,last_seen_at=?,last_change=? WHERE identity_key=?`,
          )
          .bind(json, now, input.kind, input.key),
      );
    } else {
      statements.push(this.db.prepare(audit.sql).bind(...audit.params));
      statements.push(
        this.db
          .prepare(
            `INSERT INTO acquisition_candidate(identity_key,project_key,payload_json,first_seen_at,last_seen_at,last_change) VALUES(?,?,?,?,?,?)`,
          )
          .bind(input.key, input.projectKey, json, now, now, input.kind),
      );
    }
    statements.push(
      this.db
        .prepare(
          `INSERT INTO acquisition_observation(run_id,candidate_id,group_name,change_kind,payload_json,created_at)
      VALUES(?,(SELECT id FROM acquisition_candidate WHERE identity_key=?),?,?,?,?)`,
        )
        .bind(input.runId, input.key, input.group, input.kind, json, now),
    );
    return statements;
  }
}
