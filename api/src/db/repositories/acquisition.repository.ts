import {
  acquisitionResearchMode,
  type AcquisitionCandidate,
  type AcquisitionRun,
  type AcquisitionTrace,
} from '@ruiding/shared';
import {
  auditStatement,
  guardedAuditStatement,
  type AuditSource,
} from '../transaction/audit-and-settings';

// A source homepage can cover several unrelated leads.
const fingerprint = `json_array(lower(trim(payload_json->>'buyer')), payload_json->>'kind',
  lower(trim(payload_json->>'packageNo')),
  NULLIF(lower(trim(payload_json->>'projectNo')),''),
  CASE WHEN trim(COALESCE(payload_json->>'projectNo',''))='' THEN lower(trim(payload_json->>'title')) END,
  CASE WHEN trim(COALESCE(payload_json->>'projectNo',''))='' THEN rtrim(trim(payload_json->>'canonicalUrl'),'/') END)`;
const members = `SELECT *, COALESCE(lead_key, ${fingerprint}) AS lead FROM acquisition_candidate`;
type StoredCandidate = {
  id: number;
  key: string;
  projectKey: string;
  lead: string;
  payloadJson: string;
  rowVersion: number;
  isMatch: number;
};

const runSelect = `id, request_id AS requestId, origin, retry_of AS retryOf, method_version AS methodVersion,
      model, groups_json AS groupsJson, status, started_at AS startedAt, finished_at AS finishedAt, error, summary,
      COALESCE((SELECT json_extract(output_json, '$.researchMode') FROM acquisition_trace
        WHERE run_id = acquisition_run.id AND tool = 'upload_manifest' LIMIT 1), 'hand_search') AS researchMode,
      (SELECT json_extract(output_json, '$.candidateCount') FROM acquisition_trace
        WHERE run_id = acquisition_run.id AND tool = 'upload_manifest' LIMIT 1) AS candidateCount`;
type RunRow = Omit<AcquisitionRun, 'groups' | 'researchMode' | 'candidateCount'> & {
  groupsJson: string;
  researchMode: string | null;
  candidateCount: number | null;
};
function presentRun({ groupsJson, researchMode, candidateCount, ...row }: RunRow): AcquisitionRun {
  return {
    ...row,
    groups: JSON.parse(groupsJson) as string[],
    researchMode: acquisitionResearchMode(researchMode),
    candidateCount: candidateCount == null ? null : Number(candidateCount),
  };
}

export class AcquisitionRepository {
  constructor(readonly db: D1Database) {}
  async runs() {
    const r = await this.db
      .prepare(`SELECT ${runSelect} FROM acquisition_run ORDER BY id DESC LIMIT 30`)
      .all<RunRow>();
    return r.results.map(presentRun);
  }
  async run(id: number) {
    const row = await this.db
      .prepare(`SELECT ${runSelect} FROM acquisition_run WHERE id=?`)
      .bind(id)
      .first<RunRow>();
    return row ? presentRun(row) : undefined;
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
      ? " AND EXISTS (SELECT 1 FROM acquisition_observation o JOIN members m ON m.id=o.candidate_id WHERE m.lead=c.lead AND o.run_id=? AND o.change_kind<>'not_checked')"
      : '';
    const change = runId
      ? `(SELECT CASE WHEN o.change_kind='new' AND m.payload_json->>'previousCandidateId' IS NOT NULL THEN 'changed' ELSE o.change_kind END
          FROM acquisition_observation o JOIN members m ON m.id=o.candidate_id WHERE m.lead=c.lead AND o.run_id=? AND o.change_kind<>'not_checked' ORDER BY CASE o.change_kind WHEN 'new' THEN 0 WHEN 'changed' THEN 1 WHEN 'evidence' THEN 2 ELSE 3 END,o.id DESC LIMIT 1)`
      : "CASE WHEN c.last_change='new' AND c.payload_json->>'previousCandidateId' IS NOT NULL THEN 'changed' ELSE c.last_change END";
    const ranked = `WITH members AS (${members}), ranked AS (
      SELECT *, MIN(first_seen_at) OVER (PARTITION BY lead) AS lead_first_seen,
        MAX(watched) OVER (PARTITION BY lead) AS lead_watched,
        ROW_NUMBER() OVER (PARTITION BY lead ORDER BY first_seen_at DESC,id DESC) AS position
      FROM members
    )`;
    const rows = await this.db
      .prepare(
        `${ranked} SELECT c.id,c.lead_watched AS watched,c.project_key AS projectKey,c.payload_json AS payloadJson,c.row_version AS rowVersion,c.lead_first_seen AS firstSeenAt,c.last_seen_at AS lastSeenAt,${change} AS lastChange
      FROM ranked c WHERE position=1${filter} ORDER BY c.last_seen_at DESC,c.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...(runId ? [runId, runId] : []), pageSize, (page - 1) * pageSize)
      .all();
    const count = await this.db
      .prepare(
        `${ranked} SELECT COUNT(*) AS total,COUNT(DISTINCT lead) AS projects FROM ranked c WHERE position=1${filter}`,
      )
      .bind(...(runId ? [runId] : []))
      .first<{ total: number; projects: number }>();
    return {
      items: rows.results.map(({ payloadJson, watched, ...r }) => ({
        ...r,
        watched: watched === 1,
        payload: JSON.parse(String(payloadJson)),
      })),
      ...count,
      page,
      pageSize,
    };
  }
  async setWatched(id: number, watched: boolean, source: AuditSource) {
    const audit = auditStatement({
      ...source,
      action: 'acquisition.watch',
      entityType: 'acquisition_candidate',
      entityId: id,
      before: { watched: !watched },
      after: { watched },
      rowSource: { sql: 'WHERE changes() > 0', params: [] },
    });
    const value = Number(watched);
    const [updated] = await this.db.batch([
      this.db
        .prepare(
          `WITH members AS (${members}), target AS MATERIALIZED (
            SELECT id, MAX(watched) OVER () AS lead_watched
            FROM members WHERE lead=(SELECT lead FROM members WHERE id=?)
          )
          UPDATE acquisition_candidate SET watched=?
          WHERE watched<>? AND id IN (SELECT id FROM target WHERE lead_watched<>?)`,
        )
        .bind(id, value, value, value),
      this.db.prepare(audit.sql).bind(...audit.params),
    ]);
    return updated!.meta.changes > 0;
  }
  async history(id: number) {
    return (
      await this.db
        .prepare(
          `WITH members AS (${members})
      SELECT o.id,o.candidate_id AS candidateId,o.run_id AS runId,o.change_kind AS changeKind,o.created_at AS createdAt,o.payload_json AS payloadJson
      FROM acquisition_observation o JOIN members m ON m.id=o.candidate_id
      WHERE m.lead=(SELECT lead FROM members WHERE id=?) AND o.change_kind<>'not_checked' ORDER BY o.id DESC LIMIT 100`,
        )
        .bind(id)
        .all()
    ).results.map(({ payloadJson, ...r }) => ({ ...r, payload: JSON.parse(String(payloadJson)) }));
  }
  async leadCandidates(inputs: { key: string; candidate: AcquisitionCandidate }[]) {
    const results: StoredCandidate[][] = [];
    for (let start = 0; start < inputs.length; start += 25) {
      const batch = inputs.slice(start, start + 25).map(({ key, candidate }) => {
        const { buyer, kind, packageNo, projectNo, title, canonicalUrl, demands } = candidate;
        const tokens =
          kind === 'channel' ? (title.toLowerCase().match(/[a-z][a-z0-9-]{5,}/g) ?? []) : [];
        return this.db
          .prepare(
            `WITH input AS (SELECT ? AS payload_json), members AS (${members}), matching AS (
            SELECT DISTINCT lead FROM members WHERE identity_key=? OR ${fingerprint}=(SELECT ${fingerprint} FROM input)
          )
          SELECT id,identity_key AS key,project_key AS projectKey,lead,payload_json AS payloadJson,
            row_version AS rowVersion,lead IN (SELECT lead FROM matching) AS isMatch
          FROM members WHERE lead IN (SELECT lead FROM matching) OR (
            NOT EXISTS (SELECT 1 FROM matching) AND ?=1
            AND lower(trim(payload_json->>'buyer'))=lower(trim(?))
            AND payload_json->>'kind'=?
            AND lower(trim(payload_json->>'packageNo')) IS lower(trim(?))
            AND (lower(trim(payload_json->>'title'))=lower(trim(?)) OR (
              EXISTS (SELECT 1 FROM json_each(?) token WHERE instr(lower(payload_json->>'title'),token.value)>0)
              AND EXISTS (SELECT 1 FROM json_each(payload_json,'$.demands') d
                JOIN json_each(?) proposed ON lower(trim(d.value->>'name'))=proposed.value)
            ))
          ) ORDER BY first_seen_at DESC,id DESC`,
          )
          .bind(
            JSON.stringify({ buyer, kind, packageNo, projectNo, title, canonicalUrl }),
            key,
            projectNo?.trim() ? 0 : 1,
            buyer,
            kind,
            packageNo,
            title,
            JSON.stringify(tokens),
            JSON.stringify(tokens.length ? demands.map((d) => d.name.trim().toLowerCase()) : []),
          );
      });
      results.push(...(await this.db.batch<StoredCandidate>(batch)).map((r) => r.results));
    }
    return results;
  }
  async related(id: number) {
    return (
      await this.db
        .prepare(
          `WITH members AS (${members})
        SELECT id,payload_json AS payloadJson FROM members
        WHERE lead=(SELECT lead FROM members WHERE id=?) ORDER BY first_seen_at DESC,id DESC`,
        )
        .bind(id)
        .all<{ id: number; payloadJson: string }>()
    ).results;
  }
  async byId(id: number) {
    return this.db
      .prepare(
        `SELECT id,payload_json AS payloadJson,project_key AS projectKey,lead FROM (${members}) WHERE id=?`,
      )
      .bind(id)
      .first<{ id: number; payloadJson: string; projectKey: string; lead: string }>();
  }
  saveStatements(
    input: {
      key: string;
      projectKey: string;
      leadKey?: string;
      payload: AcquisitionCandidate;
      runId: number;
      group: string;
      kind: string;
      observed?: AcquisitionCandidate;
      lastChange?: string;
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
          .bind(json, now, input.lastChange ?? input.kind, input.key),
      );
    } else {
      statements.push(this.db.prepare(audit.sql).bind(...audit.params));
      statements.push(
        this.db
          .prepare(
            `INSERT INTO acquisition_candidate(identity_key,project_key,lead_key,payload_json,first_seen_at,last_seen_at,last_change) VALUES(?,?,?,?,?,?,?)`,
          )
          .bind(input.key, input.projectKey, input.leadKey ?? null, json, now, now, input.kind),
      );
    }
    statements.push(
      this.db
        .prepare(
          `INSERT INTO acquisition_observation(run_id,candidate_id,group_name,change_kind,payload_json,created_at)
      VALUES(?,(SELECT id FROM acquisition_candidate WHERE identity_key=?),?,?,?,?)`,
        )
        .bind(
          input.runId,
          input.key,
          input.group,
          input.kind,
          input.observed ? JSON.stringify(input.observed) : json,
          now,
        ),
    );
    return statements;
  }
}
