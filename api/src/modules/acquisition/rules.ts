import {
  acquisitionPublicUrlSchema,
  type AcquisitionCandidate,
  type AcquisitionReport,
  type AcquisitionResearchMode,
  type AcquisitionTrace,
} from '@ruiding/shared';
import { z } from 'zod';
import { sha256Hex } from '../../lib/crypto';

export function liveReadFor(c: AcquisitionCandidate, traces: AcquisitionTrace[]) {
  return c.evidence.some(
    (e) =>
      ['original', 'attachment'].includes(e.kind) &&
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
  // Generic sources can mention several independent leads on the same page.
  const projectKey = await sha256Hex(
    JSON.stringify([
      normalize(c.buyer),
      c.projectNo?.trim()
        ? normalize(c.projectNo)
        : [c.kind, normalize(c.title), canonicalUrl(c.canonicalUrl)],
    ]),
  );
  const key = await sha256Hex(
    JSON.stringify([
      projectKey,
      c.kind,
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
      const sameKind = e.kind === previous.kind;
      const addedTitle = sameKind && !!e.sourceTitle && !previous.sourceTitle;
      if (
        upgraded ||
        addedTitle ||
        (evidenceRank(e.kind) === evidenceRank(previous.kind) &&
          ((e.tablesRead && !previous.tablesRead) || (live && e.traceId !== previous.traceId)))
      ) {
        evidence[at] = {
          ...e,
          id: previous.id,
          tablesRead: previous.tablesRead || e.tablesRead,
          sourceTitle: e.sourceTitle ?? (sameKind ? previous.sourceTitle : undefined),
        };
        evidenceChanged ||= upgraded || addedTitle;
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
    lookupQuery: next.lookupQuery ?? old.lookupQuery,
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
      : evidenceChanged || old.lookupQuery !== payload.lookupQuery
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

export function assessReport(
  group: string,
  report: AcquisitionReport,
  traces: AcquisitionTrace[],
  researchMode: AcquisitionResearchMode = 'hand_search',
) {
  const gaps = researchMode === 'elt' ? [] : coverageGaps(report, traces, [group]);
  // An ELT group with nothing to export is finished. It is not an unfinished hand-search review.
  if (!(researchMode === 'elt' && report.candidates.length === 0)) {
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
  }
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
  const allGaps = [...new Set([...gaps, ...report.gaps])];
  return {
    complete: researchMode === 'elt' ? allGaps.length === 0 : gaps.length === 0,
    gaps: allGaps,
  };
}
const capturedSource = z.object({
  requestedUrl: acquisitionPublicUrlSchema,
  url: acquisitionPublicUrlSchema,
  kind: z.enum(['original', 'attachment', 'index', 'entry']),
  state: z.enum(['ok', 'missing', 'restricted', 'unavailable']),
  httpStatus: z.number().int().min(100).max(599).nullable(),
  title: z.string().max(600),
  quote: z.string().max(3000),
  sourceTitle: z.string().trim().min(1).max(600).optional(),
});

const budgetLabel = /预算(?:金额|总额|价)?|最高限价/;
const awardLabel = /(?:中标|成交)(?:金额|总额|单价|额|价)|合同(?:金额|总额|单价|额|价)/;
const yuanAmounts = /(?<![\d.,-])(\d+(?:,\d{3})*(?:\.\d+)?)\s*(亿元|万元|元)/g;
const amountRange =
  /\d\s*(?:(?:亿|万)?元\s*)?[-–—~至到]\s*(?:人民币\s*)?\d+(?:,\d{3})*(?:\.\d+)?\s*(?:亿|万)?元/;
const foreignCurrency =
  /外币|美元|美金|欧元|港币|港元|英镑|日元|澳元|加元|\b(?:USD|EUR|HKD|GBP|JPY|AUD|CAD)\b/i;
const amountSuffix = /(?:为|是)?\s*[:(]?\s*(?:人民币|CNY|RMB|¥)?\s*$/i;

function singleYuanAmount(text: string) {
  if (amountRange.test(text) || foreignCurrency.test(text)) return undefined;
  const matches = [...text.matchAll(yuanAmounts)];
  if (matches.length !== 1) return undefined;
  const { 1: digits, 2: unit, index } = matches[0]!;
  const number = Number(digits!.replaceAll(',', ''));
  return {
    wan: unit === '亿元' ? number * 10_000 : unit === '元' ? number / 10_000 : number,
    index,
  };
}

function labelledAmount(text: string, label: RegExp) {
  const amount = singleYuanAmount(text);
  if (!amount) return undefined;
  const prefix = text.slice(0, amount.index);
  return new RegExp(`(?:${label.source})${amountSuffix.source}`, 'i').test(prefix)
    ? amount.wan
    : undefined;
}

function budgetScope(text: string) {
  const packageNo =
    text.match(/第\s*([\d一二三四五六七八九十]+)\s*包/)?.[1] ??
    text.match(/(?:采购|合同)包\s*([\d一二三四五六七八九十]+)/)?.[1];
  if (packageNo) return `包${packageNo.replace(/^0+/, '')}`;
  return /项目(?:总)?预算|预算(?:总额|总金额)/.test(text) ? '项目' : undefined;
}

const calendarDate =
  /(?<!\d)(?:(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?|(\d{1,2})月(\d{1,2})日)(?!\d)/g;
const deadlineLabel =
  /(?:提交|递交|投标|响应|报价|竞价)(?:投标|响应|报价)?(?:文件)?截止(?:时间|日期)?|截止(?:时间|日期)/;
const openingLabel = /开标|(?:投标|响应|报价)文件开启/;
const nonBidCutoff = new RegExp(
  `(?:报名|领购|购买|获取|登记|下载|领取)(?:(?:采购|招标|竞价)文件)?截止(?:时间|日期)?|(?:${openingLabel.source})截止(?:时间|日期)?|截止(?:时间|日期)?\\s*(?=${openingLabel.source})`,
  'g',
);
const deadlineBeforeDate = new RegExp(
  `(?:${deadlineLabel.source})(?:为|是)?\\s*[:(]?\\s*(?:北京时间)?\\s*$`,
);
const openingBeforeDate = new RegExp(
  `(?:${openingLabel.source})(?:截止)?(?:时间|日期)?(?:为|是)?\\s*[:(]?\\s*(?:北京时间)?\\s*$`,
);
const timeAfterDate = String.raw`^\s*(?:\d{1,2}(?::|时)\d{1,2}(?::\d{1,2}|分)?\s*)?\(?`;
const openingAfterDate = new RegExp(`${timeAfterDate}(?:截止)?(?:${openingLabel.source})`);
const deadlineAfterDate = new RegExp(`${timeAfterDate}(?:${deadlineLabel.source})`);
const deadlineAmendment = /原定|顺延|延期|延长至|更正为|变更为|调整为/;

function datesIn(text: string) {
  return [...text.matchAll(calendarDate)].map((match) => {
    const month = (match[2] ?? match[4])!.padStart(2, '0');
    const day = (match[3] ?? match[5])!.padStart(2, '0');
    return {
      year: match[1],
      monthDay: `${month}-${day}`,
      start: match.index,
      end: match.index + match[0].length,
    };
  });
}

function matchesDate(date: ReturnType<typeof datesIn>[number], iso: string) {
  return iso.endsWith(date.monthDay) && (!date.year || iso.startsWith(date.year));
}

function deadlineDates(text: string) {
  // An amendment can quote both the old and replacement dates under a single label.
  if (deadlineAmendment.test(text)) return [];
  const bidText = text.replace(nonBidCutoff, '');
  return datesIn(bidText).filter(
    ({ start, end }) =>
      deadlineBeforeDate.test(bidText.slice(0, start)) ||
      deadlineAfterDate.test(bidText.slice(end)),
  );
}

const resultNotice =
  /中标[（(]成交[）)]结果公告|中标(?:结果)?公告|成交(?:结果)?公告|竞价结果|采购结果|中标结果|成交结果/;
const tenderNotice = /招标公告|竞价公告|采购公告|磋商公告|询价公告/;
const resultLead = new RegExp(`^\\s*(?:${resultNotice.source})[:：，,。\\s]`);
const staticHomePath = /^\/(?:(?:index|default|home)\.(?:s?html?))?$/i;
const searchParamKey = /^(?:q|query|keyword|keywords|wd|word|search|s|key|k)$/i;

function hasFabricatedRootQuery(u: URL, kind: string) {
  if (!staticHomePath.test(u.pathname) || !u.search) return false;
  if (kind === 'entry') return true;
  return [...u.searchParams.keys()].some((k) => searchParamKey.test(k));
}

function validateFact(
  fact: AcquisitionCandidate['facts'][number],
  cited: z.infer<typeof capturedSource>[],
) {
  const quotes = cited.map(({ quote }) => quote.normalize('NFKC'));
  const value = fact.value.normalize('NFKC');
  if (fact.field === 'budget') {
    if (!budgetLabel.test(value) && awardLabel.test(value))
      throw new Error('中标、成交或合同金额不能填为采购预算');
    if (fact.amountWan !== undefined) {
      const amount = singleYuanAmount(value);
      if (!amount || Math.abs(amount.wan - fact.amountWan) > 1e-8)
        throw new Error('预算分档金额须与预算文字的单一人民币金额一致');
    }
    const claimed = singleYuanAmount(value)?.wan;
    const scope = budgetScope(value);
    const budgets = new Set(
      quotes
        .filter((quote) => {
          const sourceScope = budgetScope(quote);
          return !scope || !sourceScope || scope === sourceScope;
        })
        .map((quote) => labelledAmount(quote, budgetLabel))
        .filter((amount) => amount !== undefined),
    );
    if (
      claimed !== undefined &&
      budgets.size === 1 &&
      [...budgets].every((budget) => Math.abs(budget - claimed) > 1e-8)
    )
      throw new Error('采购预算与所引出处明确列出的预算金额不一致');
    if (
      !budgets.size &&
      quotes.some((quote) => labelledAmount(quote, awardLabel) !== undefined) &&
      !quotes.some((quote) => budgetLabel.test(quote))
    )
      throw new Error('所引出处仅列出中标、成交或合同金额，不能作为采购预算依据');
  }
  if (fact.field === 'deadline') {
    const bidValue = value.replace(nonBidCutoff, '');
    if (!deadlineLabel.test(bidValue) && (openingLabel.test(value) || value !== bidValue))
      throw new Error('开标、报名或领购时间不能填为投标或报价截止时间');
    const displayed = datesIn(value);
    if (fact.date && displayed.length === 1 && !matchesDate(displayed[0]!, fact.date))
      throw new Error('截止日期与截止时间文字不一致');
    const date =
      fact.date ??
      (displayed.length === 1 && displayed[0]?.year
        ? `${displayed[0].year}-${displayed[0].monthDay}`
        : undefined);
    const deadlines = quotes.flatMap(deadlineDates);
    if (date && deadlines.length === 1 && !matchesDate(deadlines[0]!, date))
      throw new Error('投标或报价截止日期与所引出处不一致');
    if (
      date &&
      !deadlines.length &&
      !quotes.some((quote) => deadlineAmendment.test(quote)) &&
      quotes.some((quote) =>
        datesIn(quote).some(
          (sourceDate) =>
            matchesDate(sourceDate, date) &&
            (openingBeforeDate.test(quote.slice(0, sourceDate.start)) ||
              openingAfterDate.test(quote.slice(sourceDate.end))),
        ),
      )
    )
      throw new Error('所引出处只注明开标时间，请核实投标或报价截止时间');
  }
  if (fact.field === 'stage') {
    const notices = cited.map(({ sourceTitle, title, kind, quote }) => {
      const label = sourceTitle ?? title;
      return {
        result: resultNotice.test(label) || (kind === 'index' && resultLead.test(quote)),
        tender: tenderNotice.test(label),
      };
    });
    if (fact.value === 'result' && notices.every(({ tender, result }) => tender && !result))
      throw new Error('采购公告不能作为已中标或成交的依据，请引用结果公告');
    if (fact.value === 'open' && notices.every(({ result }) => result))
      throw new Error('中标或成交公告不能作为招标中的依据，请核对当前公告阶段');
  }
}

export function validateEvidence(c: AcquisitionCandidate, traces: AcquisitionTrace[]) {
  const sources = new Map<string, z.infer<typeof capturedSource>>();
  for (const e of c.evidence) {
    const t = traces.find((t) => t.id === e.traceId && t.status === 'success');
    if (!t) throw new Error(`证据${e.id}没有成功的工具记录`);
    const captured = capturedSource.safeParse(t.output.source);
    if (!captured.success)
      throw new Error(`证据${e.id}缺少实际出处记录，请用获客技能的出处工具重新取证`);
    const s = captured.data;
    const kind = s.kind === 'entry' ? 'index' : s.kind;
    if (s.url !== e.url || e.kind !== kind)
      throw new Error(`证据${e.id}的网址或类型与出处记录不一致`);
    if (s.sourceTitle !== e.sourceTitle || (s.kind === 'entry' && e.sourceTitle))
      throw new Error(`证据${e.id}的标题与出处记录不一致，待核入口不能作为公告标题`);
    const isRead = kind === 'original' || kind === 'attachment';
    const url = new URL(s.url);
    const requestedUrl = new URL(s.requestedUrl);
    if (hasFabricatedRootQuery(url, s.kind) || hasFabricatedRootQuery(requestedUrl, s.kind))
      throw new Error(`证据${e.id}在站点根路径拼接了查询参数，请使用真实具体页面或将搜索词填入lookupQuery`);
    const tool =
      kind === 'attachment'
        ? 'read_document'
        : s.kind === 'index'
          ? 'search_public'
          : 'read_public';
    if (
      t.tool !== tool ||
      t.input.url !== s.requestedUrl ||
      !z.uuid().safeParse(t.input.sourceRecordId).success ||
      (s.state === 'ok' && (!s.httpStatus || s.httpStatus < 200 || s.httpStatus >= 300)) ||
      (s.kind !== 'entry' && (!s.quote.trim() || s.quote !== e.summary)) ||
      (s.kind === 'entry' && s.quote !== '') ||
      (s.kind !== 'index' && s.state !== 'ok') ||
      (isRead && staticHomePath.test(url.pathname) && !url.search && !/^#!?\//.test(url.hash)) ||
      (e.tablesRead && !isRead)
    )
      throw new Error(`证据${e.id}的工具、摘录或访问结果与证据类型不一致`);
    sources.set(e.id, s);
  }
  if (![...sources.values()].some((s) => s.url === c.canonicalUrl && s.state === 'ok'))
    throw new Error('主链接必须来自本条候选已打开的出处记录，失效链接请补真实待核入口');
  const requireEvidence = (field: string, ids: string[]) => {
    const cited = ids.map((id) => {
      const source = sources.get(id);
      if (!source) throw new Error(`事实${field}引用的证据${id}不存在`);
      return source;
    });
    const supporting = cited.filter((source) => source.kind !== 'entry');
    if (!supporting.length) throw new Error(`事实${field}仅引用了待核入口，请补原文或真实搜索摘要`);
    return supporting;
  };
  for (const { field, evidenceIds } of evidenceFields(c)) requireEvidence(field, evidenceIds);
  for (const fact of c.facts) validateFact(fact, requireEvidence(fact.field, fact.evidenceIds));
  const requireOriginal = (field: string, ids: string[]) => {
    const cited = requireEvidence(field, ids);
    if (!cited.some(({ kind }) => kind === 'original' || kind === 'attachment'))
      throw new Error(`${field}须引用已读取的公告原文或技术附件`);
  };
  if (c.keySpecs) requireOriginal('核心参数', c.keySpecs.evidenceIds);
  if (c.productFit === 'core_match' && !c.keySpecs)
    throw new Error('核心匹配须有公告原文或技术附件支持的核心参数');
  for (const flag of c.exclusionFlags ?? []) requireOriginal('限国产排除依据', flag.evidenceIds);
}
