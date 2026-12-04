import { z } from 'zod';
import {
  acquisitionResearchMode,
  acquisitionUploadSchema,
  acquisitionReportSchema,
  type AcquisitionCandidate,
  type AcquisitionOverview,
  type AcquisitionRunDetail,
  type AcquisitionResearchPack,
  type AcquisitionTrace,
  type AcquisitionUpload,
  type AcquisitionUploadCheck,
  type AcquisitionUploadReceipt,
} from '@ruiding/shared';
import type { AppEnv } from '../../env';
import { AcquisitionRepository } from '../../db/repositories/acquisition.repository';
import { guardedAuditStatement, type AuditSource } from '../../db/transaction/audit-and-settings';
import { isUniqueConstraintFailure, runGuardedBatch } from '../../db/transaction/guarded-batch';
import { sha256Hex } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import {
  groups,
  manifest,
  productsFor,
  candidateFieldsGuide,
  researchInstructions,
  method,
  task,
  resultTemplate,
  searchGuide,
} from './resources';
import {
  identity,
  canonicalUrl,
  mergeObservation,
  assessReport,
  liveReadFor,
  evidenceFields,
  evidenceKey,
} from './rules';
import { validateAcquisitionUpload } from './validation';

export class AcquisitionService {
  readonly repo: AcquisitionRepository;
  constructor(readonly env: AppEnv) {
    this.repo = new AcquisitionRepository(env.DB);
  }
  async runDetail(id: number): Promise<AcquisitionRunDetail> {
    const run = await this.repo.run(id);
    if (!run) throw new AppError('NOT_FOUND', '找不到此研究运行');
    const traces = await this.repo.traces(id);
    const researchMode = acquisitionResearchMode(run.researchMode);
    return {
      run,
      traces,
      gaps: traces
        .filter((t) => t.tool === 'review_report')
        .map((t) => ({
          group: t.groupName,
          items: assessReport(
            t.groupName,
            acquisitionReportSchema.parse(t.output),
            traces,
            researchMode,
          ).gaps,
        }))
        .filter((g) => g.items.length),
    };
  }
  async overview(): Promise<AcquisitionOverview> {
    const rows = await this.env.DB.batch([
      this.env.DB.prepare(
        'SELECT url,required,reason,last_success AS lastSuccess,last_failure AS lastFailure FROM acquisition_source ORDER BY required DESC,url',
      ),
      this.env.DB.prepare(
        'SELECT name,last_assigned AS lastAssigned,last_complete AS lastComplete FROM acquisition_group',
      ),
      this.env.DB.prepare(
        "SELECT MAX(created_at) AS lastUploadedAt FROM acquisition_trace WHERE tool='upload_manifest' AND status='success'",
      ),
    ]);
    const saved = rows[1]!.results as AcquisitionOverview['groups'];
    return {
      lastUploadedAt: (rows[2]!.results[0] as { lastUploadedAt: string | null }).lastUploadedAt,
      runs: await this.repo.runs(),
      sources: rows[0]!.results as AcquisitionOverview['sources'],
      groups: groups
        .map(
          (name) =>
            saved.find((g) => g.name === name) ?? { name, lastAssigned: null, lastComplete: null },
        )
        .sort(
          (a, b) =>
            (a.lastComplete ?? '').localeCompare(b.lastComplete ?? '') ||
            (a.lastAssigned ?? '').localeCompare(b.lastAssigned ?? '') ||
            a.name.localeCompare(b.name),
        ),
    };
  }
  async researchPack(): Promise<AcquisitionResearchPack> {
    const overview = await this.overview();
    const selected = overview.groups.map((g) => g.name);
    const previousLimit = 200;
    const rows = await this.env.DB.prepare(
      `SELECT id,payload_json AS payloadJson FROM acquisition_candidate ORDER BY
       (SELECT value->>'value' FROM json_each(acquisition_candidate.payload_json,'$.facts') WHERE value->>'field'='deadline') IS NULL,
       (SELECT value->>'value' FROM json_each(acquisition_candidate.payload_json,'$.facts') WHERE value->>'field'='deadline'),last_seen_at LIMIT ?`,
    )
      .bind(previousLimit)
      .all<{ id: number; payloadJson: string }>();
    const count = await this.env.DB.prepare(
      'SELECT COUNT(*) AS n FROM acquisition_candidate',
    ).first<{ n: number }>();
    const generatedAt = new Date().toISOString();
    return {
      formatVersion: 1,
      methodVersion: manifest.version,
      generatedAt,
      instructions: researchInstructions(previousLimit),
      groups: selected,
      products: groups.flatMap(productsFor),
      materials: {
        method,
        task,
        resultTemplate: `${resultTemplate}\n\n${candidateFieldsGuide}`,
        searchGuide,
      },
      previous: rows.results.map((r) => ({
        id: r.id,
        ...(JSON.parse(r.payloadJson) as AcquisitionCandidate),
      })),
      previousTotal: count!.n,
      previousLimit,
      sources: overview.sources,
      coverage: overview.groups,
      resultSchema: z.toJSONSchema(acquisitionUploadSchema),
      resultTemplate: {
        formatVersion: 1,
        requestId: crypto.randomUUID(),
        methodVersion: manifest.version,
        model: '填写本机实际使用的模型',
        startedAt: generatedAt,
        finishedAt: generatedAt,
        groups: selected,
        traces: [],
        reports: selected.map((group) => ({
          group,
          report: {
            candidates: [],
            summary: '',
            gaps: ['尚未执行本机研究'],
            checks: [],
            reviewed: false,
          },
        })),
      },
    };
  }
  async setWatched(id: number, watched: boolean, source: AuditSource) {
    const changed = await this.repo.setWatched(id, watched, source);
    if (!changed && !(await this.repo.byId(id))) throw new AppError('NOT_FOUND', '找不到此研究候选');
    return { watched };
  }

  async uploadReceipt(
    requestId: string,
    hash?: string,
    duplicate = false,
  ): Promise<AcquisitionUploadReceipt | null> {
    const run = await this.env.DB.prepare(
      `SELECT r.id,r.status,t.output_json AS manifest FROM acquisition_run r
       LEFT JOIN acquisition_trace t ON t.run_id=r.id AND t.tool='upload_manifest' WHERE r.request_id=?`,
    )
      .bind(requestId)
      .first<{ id: number; status: string; manifest: string | null }>();
    if (!run) return null;
    if (!run.manifest || (hash && JSON.parse(run.manifest).sha256 !== hash))
      throw new AppError(
        'STALE_WRITE',
        '这个研究编号已有不同结果，请核对文件；新一轮研究须在本机生成新的研究编号，同一轮重传请保留原文件',
      );
    if (run.status !== 'success' && run.status !== 'partial')
      throw new AppError('STALE_WRITE', '这轮记录尚未完成，请刷新后核对');
    const n = await this.env.DB.prepare(
      "SELECT COUNT(DISTINCT candidate_id) AS n FROM acquisition_observation WHERE run_id=? AND change_kind<>'not_checked'",
    )
      .bind(run.id)
      .first<{ n: number }>();
    const manifest = JSON.parse(run.manifest) as { sha256: string; uploadedAt: string };
    return {
      id: run.id,
      status: run.status,
      candidates: n!.n,
      duplicate,
      requestId,
      sha256: manifest.sha256,
      uploadedAt: manifest.uploadedAt,
      gaps: (await this.runDetail(run.id)).gaps,
    };
  }
  private async planCandidates(reports: AcquisitionUpload['reports'], traces: AcquisitionTrace[]) {
    const pending = new Map<
      string,
      {
        ids: { key: string; projectKey: string; leadKey?: string };
        payload: AcquisitionCandidate;
        rowVersion: number;
        candidateId: number | null;
        lastChange: string;
      }
    >();
    const items: AcquisitionUploadCheck['items'] = [];
    const entries = [];
    const candidates = reports.flatMap(({ report }) => report.candidates);
    const identities = await Promise.all(candidates.map(identity));
    const lookup = await this.repo.leadCandidates(
      candidates.map((candidate, i) => ({ key: identities[i]!.key, candidate })),
    );
    let position = 0;
    for (const { group, report } of reports) {
      const seen = new Set<string>();
      for (const c of report.candidates) {
        const incoming = identities[position]!;
        const rows = lookup[position++]!;
        let ids: { key: string; projectKey: string; leadKey?: string } = incoming;
        const matches = rows.filter((m) => m.isMatch);
        const exact = matches.find((m) => m.key === incoming.key);
        let stored = matches[0];
        let reason: string | undefined;
        if (c.previousCandidateId !== null) {
          const previous = await this.repo.byId(c.previousCandidateId);
          const old = previous && (JSON.parse(previous.payloadJson) as AcquisitionCandidate);
          const original = c.evidence.find(
            (e) =>
              e.id === c.relationEvidenceId &&
              ['original', 'attachment'].includes(e.kind) &&
              traces.some(
                (t) =>
                  t.phase === 'review' &&
                  t.status === 'success' &&
                  ['read_public', 'read_document'].includes(t.tool) &&
                  t.input.url === e.url,
              ),
          );
          if (!previous || !old || !original) reason = '轮次关系缺旧记录或独立读取的原始证据';
          else if (old.buyer !== c.buyer || old.packageNo !== c.packageNo || old.kind !== c.kind)
            reason = '不同机构、线索类型或采购包不可自动关联轮次';
          else if (
            old.roundKey === c.roundKey ||
            old.evidence.some((e) => canonicalUrl(e.url) === canonicalUrl(original.url))
          )
            reason = '新轮次需要有别于旧轮次的公告原文';
          else {
            ids = { ...incoming, projectKey: previous.projectKey, leadKey: previous.lead };
            stored = exact;
          }
        } else if (new Set(matches.map((m) => m.lead)).size > 1) {
          reason = '有多个可能对应的旧线索，请核对后再提交';
        } else if (!stored && rows[0]) {
          items.push({
            group,
            title: c.title,
            candidateId: rows[0].id,
            action: 'needs_review',
            reason: '同一机构已有同名或同产品线的线索，请核对是不是同一事项',
          });
          continue;
        }
        if (reason) {
          items.push({
            group,
            title: c.title,
            candidateId: c.previousCandidateId ?? stored?.id ?? null,
            action: 'needs_review',
            reason,
          });
          continue;
        }
        const scope = JSON.stringify([
          incoming.projectKey,
          c.kind,
          c.packageNo?.normalize('NFKC').trim().toLowerCase() ?? null,
        ]);
        const slot = stored?.key ?? (ids.leadKey ? ids.key : scope);
        const earlier = pending.get(slot);
        if (stored) ids = { key: stored.key, projectKey: stored.projectKey };
        if (earlier) ids = earlier.ids;
        if (seen.has(ids.key)) {
          items.push({
            group,
            title: c.title,
            candidateId: stored?.id ?? null,
            action: 'needs_review',
            reason: '本组有多条内容归到同一线索，请合并需求和证据后重试',
          });
          continue;
        }
        seen.add(ids.key);
        const old =
          earlier?.payload ?? (stored && (JSON.parse(stored.payloadJson) as AcquisitionCandidate));
        const oldVersion = earlier?.rowVersion ?? stored?.rowVersion;
        const replacements = new Map<string, string>();
        for (const e of c.evidence) {
          const stable = (await sha256Hex(evidenceKey(e))).slice(0, 24);
          replacements.set(e.id, stable);
          e.id = stable;
        }
        for (const field of evidenceFields(c))
          for (let i = 0; i < field.evidenceIds.length; i++)
            field.evidenceIds[i] = replacements.get(field.evidenceIds[i]!)!;
        if (c.relationEvidenceId) c.relationEvidenceId = replacements.get(c.relationEvidenceId)!;
        // A weak historical alias with different wording or source must not replace the latest snapshot.
        const alias =
          old &&
          stored?.lead.startsWith('reviewed:') &&
          (old.title !== c.title ||
            canonicalUrl(old.canonicalUrl) !== canonicalUrl(c.canonicalUrl));
        const current = old
          ? {
              ...c,
              roundKey: old.roundKey,
              previousCandidateId: old.previousCandidateId,
              relationEvidenceId: old.relationEvidenceId,
              projectNo: old.projectNo,
              packageNo: old.packageNo,
              canonicalUrl: old.projectNo ? c.canonicalUrl : old.canonicalUrl,
            }
          : c;
        const merged = alias
          ? { payload: old, kind: 'unverified' }
          : old
            ? mergeObservation(old, current, liveReadFor(c, traces))
            : { payload: c, kind: 'new' };
        const candidateId = earlier?.candidateId ?? stored?.id ?? null;
        const action =
          merged.kind === 'new' || merged.kind === 'changed' || merged.kind === 'evidence'
            ? merged.kind
            : 'reviewed';
        items.push({ group, title: c.title, candidateId, action });
        const changes = ['new', 'changed', 'evidence', 'unchanged', 'unverified'];
        const lastChange =
          earlier && changes.indexOf(earlier.lastChange) < changes.indexOf(merged.kind)
            ? earlier.lastChange
            : merged.kind;
        entries.push({
          ...ids,
          ...merged,
          group,
          lastChange,
          observed: alias ? c : undefined,
          old: oldVersion === undefined ? null : { rowVersion: oldVersion },
        });
        pending.set(slot, {
          ids,
          payload: merged.payload,
          rowVersion: (oldVersion ?? 0) + 1,
          candidateId,
          lastChange,
        });
      }
    }
    return { items, entries };
  }
  async checkUpload(body: AcquisitionUpload): Promise<AcquisitionUploadCheck> {
    const hash = await sha256Hex(JSON.stringify(body));
    if (await this.uploadReceipt(body.requestId, hash, true))
      return { alreadySaved: true, items: [] };
    await validateAcquisitionUpload(body);
    const { items } = await this.planCandidates(
      structuredClone(body.reports),
      body.traces.map((t) => ({ ...t, runId: 0 })),
    );
    return { alreadySaved: false, items };
  }
  async upload(body: AcquisitionUpload, source: AuditSource): Promise<AcquisitionUploadReceipt> {
    const hash = await sha256Hex(JSON.stringify(body));
    const duplicate = await this.uploadReceipt(body.requestId, hash, true);
    if (duplicate) return duplicate;
    const invalid = (message: string): never => {
      throw new AppError('VALIDATION_ERROR', message);
    };
    await validateAcquisitionUpload(body);
    const researchMode = acquisitionResearchMode(body.researchMode);
    const counters = await this.env.DB.prepare(
      'SELECT COALESCE((SELECT MAX(id) FROM acquisition_run),0) AS runMax,COALESCE((SELECT MAX(id) FROM acquisition_trace),0) AS traceMax',
    ).first<{ runMax: number; traceMax: number }>();
    const runId = counters!.runMax + 1;
    const traceIds = new Map(body.traces.map((t, i) => [t.id, counters!.traceMax + i + 1]));
    const traces: AcquisitionTrace[] = body.traces.map((t) => ({
      ...t,
      id: traceIds.get(t.id)!,
      runId,
    }));
    const mapTrace = (id: number) =>
      traceIds.get(id) ?? invalid(`工具记录${id}不存在，不能引用旧轮次的轨迹号`);
    const reports = structuredClone(body.reports);
    for (const { report } of reports) {
      for (const c of report.candidates)
        for (const e of c.evidence) e.traceId = mapTrace(e.traceId);
      for (const check of report.checks) {
        check.traceIds = check.traceIds.map(mapTrace);
        check.adjustmentTraceIds = check.adjustmentTraceIds.map(mapTrace);
      }
    }
    const guard = guardedAuditStatement({
      ...source,
      action: 'acquisition.upload',
      entityType: 'acquisition_run',
      entityId: runId,
      after: { requestId: body.requestId, sha256: hash, groups: body.groups },
      guards: [],
      // One acquisition upload at a time; guard explicit IDs so all trace references save in one atomic batch.
      requireCondition: {
        sql: 'COALESCE((SELECT MAX(id) FROM acquisition_run),0)=? AND COALESCE((SELECT MAX(id) FROM acquisition_trace),0)=?',
        params: [counters!.runMax, counters!.traceMax],
      },
    });
    const statements: D1PreparedStatement[] = [
      this.env.DB.prepare(guard.sql).bind(...guard.params),
    ];
    const candidateStatements: D1PreparedStatement[] = [];
    const plan = await this.planCandidates(reports, traces);
    const conflict = plan.items.find((item) => item.action === 'needs_review');
    if (conflict)
      invalid(
        `${conflict.group}“${conflict.title}”：${conflict.reason}${conflict.candidateId ? `（旧线索 #${conflict.candidateId}）` : ''}`,
      );
    for (const entry of plan.entries)
      candidateStatements.push(...this.repo.saveStatements({ ...entry, runId }, source));
    const gaps: string[] = [];
    for (const { group, report } of reports) {
      const assessment = assessReport(group, report, traces, researchMode);
      gaps.push(...assessment.gaps.map((gap) => `${group}：${gap}`));
      candidateStatements.push(
        this.env.DB.prepare(
          `INSERT INTO acquisition_group(name,last_assigned,last_complete) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET
         last_assigned=MAX(COALESCE(last_assigned,''),excluded.last_assigned),
         last_complete=CASE WHEN excluded.last_complete IS NULL THEN last_complete ELSE MAX(COALESCE(last_complete,''),excluded.last_complete) END`,
        ).bind(
          group,
          body.finishedAt,
          researchMode === 'elt' ? null : assessment.complete ? body.finishedAt : null,
        ),
      );
    }
    const status = gaps.length ? 'partial' : 'success';
    statements.push(
      this.env.DB.prepare(
        `INSERT INTO acquisition_run(id,request_id,origin,method_version,model,groups_json,status,started_at,finished_at,error,summary,real_validated)
       VALUES(?,?,'manual',?,?,?,?,?,?,?,?,0)`,
      ).bind(
        runId,
        body.requestId,
        body.methodVersion,
        body.model,
        JSON.stringify(body.groups),
        status,
        body.startedAt,
        body.finishedAt,
        gaps.length ? [...new Set(gaps)].join('\n') : null,
        reports.map((r) => `${r.group}：${r.report.summary}`).join('\n'),
      ),
    );
    for (const t of traces)
      statements.push(
        this.env.DB.prepare(
          'INSERT INTO acquisition_trace(id,run_id,group_name,phase,direction,tool,input_json,output_json,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        ).bind(
          t.id,
          runId,
          t.groupName,
          t.phase,
          t.direction,
          t.tool,
          JSON.stringify(t.input),
          JSON.stringify(t.output),
          t.status,
          t.createdAt,
        ),
      );
    statements.push(
      this.env.DB.prepare(
        `INSERT INTO acquisition_trace(id,run_id,group_name,phase,direction,tool,input_json,output_json,status,created_at) VALUES(?,?,'上传','review','source','upload_manifest','{}',?,'success',?)`,
      ).bind(
        counters!.traceMax + traces.length + 1,
        runId,
        JSON.stringify({
          sha256: hash,
          kind: 'local_upload',
          uploadedAt: source.createdAt,
          researchMode,
          candidateCount: body.reports.reduce((count, item) => count + item.report.candidates.length, 0),
        }),
        source.createdAt,
      ),
    );
    for (const [i, { group, report }] of reports.entries())
      statements.push(
        this.env.DB.prepare(
          `INSERT INTO acquisition_trace(id,run_id,group_name,phase,direction,tool,input_json,output_json,status,created_at) VALUES(?,?,?,'review','source','review_report','{}',?,'success',?)`,
        ).bind(
          counters!.traceMax + traces.length + 2 + i,
          runId,
          group,
          JSON.stringify(report),
          body.finishedAt,
        ),
      );
    statements.push(...candidateStatements);
    for (const t of traces.filter((t) => t.tool !== 'search_public'))
      statements.push(
        this.env.DB.prepare(
          `INSERT INTO acquisition_source(url,required,reason,last_success,last_failure) VALUES(?,0,'本机研究读取记录',?,?)
       ON CONFLICT(url) DO UPDATE SET
       last_success=CASE WHEN excluded.last_success IS NULL THEN last_success ELSE MAX(COALESCE(last_success,''),excluded.last_success) END,
       last_failure=CASE WHEN excluded.last_failure IS NULL THEN last_failure ELSE MAX(COALESCE(last_failure,''),excluded.last_failure) END`,
        ).bind(
          t.input.url,
          t.status === 'success' ? t.createdAt : null,
          t.status === 'failed' ? t.createdAt : null,
        ),
      );
    statements.push(
      this.env.DB.prepare(
        `INSERT OR IGNORE INTO acquisition_observation(run_id,candidate_id,group_name,change_kind,payload_json,created_at)
       SELECT ?,id,'followup','not_checked',payload_json,? FROM acquisition_candidate c
       WHERE NOT EXISTS(SELECT 1 FROM acquisition_observation o WHERE o.run_id=? AND o.candidate_id=c.id)`,
      ).bind(runId, source.createdAt, runId),
    );
    try {
      await runGuardedBatch(this.env.DB, statements);
    } catch (error) {
      if (
        isUniqueConstraintFailure(error) ||
        (error instanceof AppError && error.code === 'STALE_WRITE')
      ) {
        const same = await this.uploadReceipt(body.requestId, hash, true);
        if (same) return same;
        throw new AppError('STALE_WRITE', '研究记录刚有变化，本次未保存，请重新上传同一文件');
      }
      throw error;
    }
    const receipt = await this.uploadReceipt(body.requestId, hash);
    if (!receipt) throw new Error('已保存的获客运行缺少回执');
    return receipt;
  }
}
