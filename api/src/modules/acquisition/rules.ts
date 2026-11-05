import type { AcquisitionCandidate, AcquisitionReport, AcquisitionTrace } from '@ruiding/shared';
import { sha256Hex } from '../../lib/crypto';

export function liveReadFor(c: AcquisitionCandidate, traces: AcquisitionTrace[]) {
  return c.evidence.some((e) =>
    traces.some(
      (t) =>
        t.id === e.traceId &&
        t.phase === 'review' &&
        t.status === 'success' &&
        ['read_public', 'read_document'].includes(t.tool),
    ),
  );
}

export function canonicalUrl(value: string) {
  const u = new URL(value);
  // Hash routers identify different pages; ordinary in-page anchors do not.
  if (!/^#!?\//.test(u.hash)) u.hash = '';
  for (const k of [...u.searchParams.keys()])
    if (/^utm_|^(spm|from)$/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  return u.toString();
}
const normalize = (s: string) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

// All public fields share the same evidence-reference checks.
export const evidenceKey = (e: AcquisitionCandidate['evidence'][number]) =>
  JSON.stringify([e.url, e.location, e.summary]);

const evidenceRank = (kind: string) =>
  ({ index: 0, cached: 1, repost: 1, original: 2, attachment: 2 })[kind] ?? 0;

function publicationDate(c: AcquisitionCandidate) {
  const text = c.facts.find((f) => f.field === 'publishedAt')?.value;
  const match = text?.match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})(?:日)?(?:$|[T\s])/);
  if (!match) return null;
  const [, y, m, d] = match;
  const iso = `${y}-${m!.padStart(2, '0')}-${d!.padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

export function evidenceFields(c: AcquisitionCandidate) {
  return [
    ...c.facts.map((f) => ({
      field: f.field as string,
      evidenceIds: f.evidenceIds,
    })),
    ...(c.region ? [{ field: '地区', evidenceIds: c.region.evidenceIds }] : []),
    ...(c.keySpecs ? [{ field: '核心参数', evidenceIds: c.keySpecs.evidenceIds }] : []),
    ...(c.exclusionFlags ?? []).map((flag) => ({
      field: `排除依据（${flag.code}）`,
      evidenceIds: flag.evidenceIds,
    })),
    ...(c.contacts ?? []).map((contact) => ({
      field: `联系人（${contact.organization}）`,
      evidenceIds: contact.evidenceIds,
    })),
    ...(c.suppliers ?? []).map((supplier) => ({
      field: `供货方（${supplier.name}）`,
      evidenceIds: supplier.evidenceIds,
    })),
  ];
}

function mergeEntries<T extends { evidenceIds: string[] }>(
  old: T[] | undefined,
  next: T[] | undefined,
  key: (entry: T) => string,
) {
  if (!old && !next) return undefined;
  const entries = new Map((old ?? []).map((entry) => [key(entry), entry]));
  for (const entry of next ?? []) {
    const previous = entries.get(key(entry));
    const known = Object.fromEntries(
      Object.entries(entry).filter(([, value]) => value !== undefined),
    );
    entries.set(
      key(entry),
      previous
        ? {
            ...previous,
            ...known,
            evidenceIds: [...new Set([...previous.evidenceIds, ...entry.evidenceIds])],
          }
        : entry,
    );
  }
  return [...entries.values()];
}
export async function identity(c: AcquisitionCandidate) {
  // Missing project numbers stay URL-scoped; similar institution/title names never force a match.
  const projectKey = await sha256Hex(
    JSON.stringify([
      normalize(c.buyer),
      c.projectNo ? normalize(c.projectNo) : canonicalUrl(c.canonicalUrl),
    ]),
  );
  const key = await sha256Hex(
    JSON.stringify([
      projectKey,
      c.packageNo === null ? 'unknown-package' : normalize(c.packageNo),
      normalize(c.roundKey),
    ]),
  );
  return { projectKey, key };
}
export function mergeObservation(
  old: AcquisitionCandidate,
  next: AcquisitionCandidate,
  live: boolean,
) {
  old = structuredClone(old);
  next = structuredClone(next);
  const evidence = [...old.evidence];
  const replacements = new Map<string, string>();
  let evidenceChanged = false;
  for (const e of next.evidence) {
    const at = evidence.findIndex((v) => evidenceKey(v) === evidenceKey(e));
    if (at < 0) {
      evidence.push(e);
      evidenceChanged = true;
    } else {
      const previous = evidence[at]!;
      replacements.set(e.id, previous.id);
      const upgraded =
        evidenceRank(e.kind) > evidenceRank(previous.kind) ||
        (evidenceRank(e.kind) === evidenceRank(previous.kind) &&
          e.tablesRead &&
          !previous.tablesRead);
      if (
        upgraded ||
        (evidenceRank(e.kind) === evidenceRank(previous.kind) &&
          ((e.tablesRead && !previous.tablesRead) || (live && e.traceId !== previous.traceId)))
      ) {
        evidence[at] = { ...e, id: previous.id, tablesRead: previous.tablesRead || e.tablesRead };
        evidenceChanged ||= upgraded;
      }
    }
  }
  for (const field of evidenceFields(next))
    for (let i = 0; i < field.evidenceIds.length; i++)
      field.evidenceIds[i] = replacements.get(field.evidenceIds[i]!) ?? field.evidenceIds[i]!;
  if (next.relationEvidenceId)
    next.relationEvidenceId = replacements.get(next.relationEvidenceId) ?? next.relationEvidenceId;
  for (const e of next.evidence) e.id = replacements.get(e.id) ?? e.id;
  const facts = [...old.facts];
  const oldDate = publicationDate(old),
    newDate = publicationDate(next);
  const older = !!(oldDate && newDate && newDate < oldDate);
  const terminal = new Set(['terminated', 'failed', 'result', 'contract']);
  const oldStage = old.facts.find((f) => f.field === 'stage')?.value;
  const unknowns = [...next.unknowns];
  for (const f of next.facts) {
    const at = facts.findIndex((v) => v.field === f.field);
    if (at < 0) facts.push(f);
    else if (!older) {
      if (
        f.field === 'stage' &&
        oldStage &&
        terminal.has(oldStage) &&
        !terminal.has(f.value) &&
        !(newDate && oldDate && newDate > oldDate)
      )
        unknowns.push('旧轮次已结束；新开放状态缺更新公告，保留原状态并待核轮次');
      else {
        const rank = (c: AcquisitionCandidate, ids: string[]) =>
          Math.max(...ids.map((id) => evidenceRank(c.evidence.find((e) => e.id === id)!.kind)));
        if (rank(next, f.evidenceIds) < rank(old, facts[at]!.evidenceIds))
          unknowns.push(
            `${f.field}的新来源可信程度较低，保留已有事实；新线索待核：${f.value.slice(0, 450)}`,
          );
        else facts[at] = f;
      }
    }
  }
  const demandMap = new Map(
    [...old.demands, ...next.demands].map((d) => [`${d.group}:${normalize(d.name)}`, d]),
  );
  const payload = {
    ...next,
    region: older ? (old.region ?? next.region) : (next.region ?? old.region),
    keySpecs: older ? (old.keySpecs ?? next.keySpecs) : (next.keySpecs ?? old.keySpecs),
    productFit: older ? (old.productFit ?? next.productFit) : (next.productFit ?? old.productFit),
    exclusionFlags: older
      ? (old.exclusionFlags ?? next.exclusionFlags)
      : (next.exclusionFlags ?? old.exclusionFlags),
    contacts: mergeEntries(
      older ? next.contacts : old.contacts,
      older ? old.contacts : next.contacts,
      (c) =>
        JSON.stringify([
          c.role,
          normalize(c.organization),
          c.name ? normalize(c.name) : [c.phone, c.email],
          c.department ? normalize(c.department) : '',
        ]),
    ),
    suppliers: mergeEntries(
      older ? next.suppliers : old.suppliers,
      older ? old.suppliers : next.suppliers,
      (s) => JSON.stringify([s.role, normalize(s.name), normalize(s.scope)]),
    ),
    unknowns: [...new Set(unknowns)],
    facts,
    demands: [...demandMap.values()],
    evidence,
  };
  const factual = (c: AcquisitionCandidate) =>
    JSON.stringify({
      facts: [...c.facts]
        .map(({ evidenceIds: _ids, ...fact }) => fact)
        .sort((a, b) => a.field.localeCompare(b.field)),
      demands: c.demands
        .map(({ name, group }) => ({ name, group }))
        .sort((a, b) => (a.group + a.name).localeCompare(b.group + b.name)),
      region: c.region
        ? { province: c.region.province, city: c.region.city, subject: c.region.subject }
        : undefined,
      keySpecs: c.keySpecs?.text,
      productFit: c.productFit,
      exclusionFlags: (c.exclusionFlags ?? [])
        .map(({ evidenceIds: _ids, ...flag }) => flag)
        .sort((a, b) => a.code.localeCompare(b.code)),
      contacts: (c.contacts ?? [])
        .map(({ evidenceIds: _ids, ...contact }) => JSON.stringify(contact))
        .sort(),
      suppliers: (c.suppliers ?? [])
        .map(({ evidenceIds: _ids, ...supplier }) => JSON.stringify(supplier))
        .sort(),
    });
  const kind =
    factual(old) !== factual(payload)
      ? 'changed'
      : evidenceChanged
        ? 'evidence'
        : live
          ? 'unchanged'
          : 'unverified';
  return { payload, kind };
}
export function coverageGaps(
  report: AcquisitionReport,
  traces: AcquisitionTrace[],
  groups: string[],
) {
  const gaps: string[] = [];
  for (const group of groups)
    for (const [direction, name] of [
      ['intent', '采购意向'],
      ['tender', '招标采购'],
      ['early', '项目或团队'],
      ['result', '采购结果'],
      ['channel', '合作渠道'],
    ]) {
      const check = report.checks.find((c) => c.group === group && c.direction === direction);
      const actual = traces.filter(
        (t) => t.tool === 'search_public' && t.direction === direction && t.status === 'success',
      );
      if (!check || !check.traceIds.some((id) => actual.some((t) => t.id === id)))
        gaps.push(`${name}缺实际查询`);
      else if (
        !check.relevant &&
        !check.adjustmentTraceIds.some((id) =>
          actual.some((t) => t.id === id && t.input.adjustment === true),
        )
      )
        gaps.push(`${name}无有效结果且未调整`);
    }
  return gaps;
}

export function assessReport(group: string, report: AcquisitionReport, traces: AcquisitionTrace[]) {
  const gaps = coverageGaps(report, traces, [group]);
  if (!report.reviewed) gaps.push('未完成独立复核');
  else if (
    !traces.some(
      (t) =>
        t.phase === 'review' &&
        t.status === 'success' &&
        (t.groupName === group ||
          (['read_public', 'read_document'].includes(t.tool) &&
            report.candidates.some((c) => c.evidence.some((e) => e.url === t.input.url)))) &&
        ['search_public', 'read_public', 'read_document'].includes(t.tool),
    )
  )
    gaps.push('缺独立复核的实际记录');
  const unread = report.candidates.filter(
    (c) =>
      !c.evidence.some(
        (e) =>
          ['original', 'attachment'].includes(e.kind) &&
          traces.some(
            (t) =>
              t.id === e.traceId &&
              t.status === 'success' &&
              ['read_public', 'read_document'].includes(t.tool),
          ),
      ),
  ).length;
  if (unread) gaps.push(`${unread}项候选尚缺原文读取记录，保留为待核线索`);
  return { complete: gaps.length === 0, gaps: [...new Set([...gaps, ...report.gaps])] };
}
export function validateEvidence(c: AcquisitionCandidate, traces: AcquisitionTrace[]) {
  for (const e of c.evidence) {
    const t = traces.find((t) => t.id === e.traceId && t.status === 'success');
    if (!t) throw new Error(`证据${e.id}没有成功的工具记录`);
    const containsUrl = (value: unknown): boolean => {
      if (typeof value === 'string')
        return (
          value === e.url ||
          (value.match(/https?:\/\/[^\s<>"'`\\]+/g) ?? []).some(
            (url) => url.replace(/[)）.,;，。；]+$/, '') === e.url,
          )
        );
      if (Array.isArray(value)) return value.some(containsUrl);
      return !!value && typeof value === 'object' && Object.values(value).some(containsUrl);
    };
    if (!containsUrl(t.output) && t.input.url !== e.url)
      throw new Error(`证据${e.id}的URL未出现在工具结果`);
    if (
      ['original', 'attachment'].includes(e.kind) &&
      !['read_public', 'read_document'].includes(t.tool)
    )
      throw new Error(`证据${e.id}未读取原文，搜索摘要请标为index`);
  }
  for (const f of evidenceFields(c))
    for (const id of f.evidenceIds) {
      const e = c.evidence.find((e) => e.id === id);
      if (!e) throw new Error(`事实${f.field}引用的证据${id}不存在`);
      const trace = traces.find((t) => t.id === e.traceId && t.status === 'success');
      if (!trace) throw new Error(`事实${f.field}引用的证据${id}缺成功的工具记录`);
    }
}
