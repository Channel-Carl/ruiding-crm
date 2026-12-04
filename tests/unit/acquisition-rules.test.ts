import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { manifest, groups, method, task } from '../../api/src/modules/acquisition/resources';
import type { AcquisitionCandidate, AcquisitionReport, AcquisitionTrace } from '@ruiding/shared';
import {
  acquisitionCandidateSchema,
  acquisitionFactSchema,
  acquisitionPublicUrlSchema,
  acquisitionResearchMode,
  acquisitionUploadSchema,
} from '@ruiding/shared';
import { validateAcquisitionUpload } from '../../api/src/modules/acquisition/validation';
import {
  identity,
  mergeObservation,
  validateEvidence,
  coverageGaps,
  assessReport,
  canonicalUrl,
} from '../../api/src/modules/acquisition/rules';
const candidate = (extra: Partial<AcquisitionCandidate> = {}): AcquisitionCandidate => ({
  kind: 'procurement',
  buyer: '测试大学',
  role: '采购人',
  title: '仪器采购',
  projectNo: 'P-001',
  packageNo: '01',
  roundKey: 'https://public.edu.cn/notice/1',
  canonicalUrl: 'https://public.edu.cn/notice/1',
  previousCandidateId: null,
  relationEvidenceId: null,
  demands: [{ name: '测试需求', group: '叶片气孔', basis: '测试用途' }],
  facts: [],
  evidence: [
    {
      id: 'e1',
      traceId: 1,
      url: 'https://public.edu.cn/notice/1',
      location: '第1页第2行',
      summary: '测试证据',
      kind: 'original',
      tablesRead: true,
    },
  ],
  judgment: '用途待核',
  unknowns: ['型号适配未知'],
  nextSteps: ['读取技术附件'],
  priority: 'evidence_needed',
  ...extra,
});

function captured(
  url = 'https://public.edu.cn/notice/1',
  kind: 'original' | 'index' | 'entry' = 'original',
  title = '测试公告',
) {
  return {
    input: { url, sourceRecordId: 'd971f95d-91f0-4809-975a-dcaa416d180a', query: '测试查询' },
    output: {
      source: {
        requestedUrl: url,
        url,
        kind,
        state: 'ok',
        httpStatus: 200,
        title,
        quote: kind === 'entry' ? '' : '测试证据',
      },
    },
  };
}

describe('local and server acquisition validation', () => {
  const upload = () =>
    acquisitionUploadSchema.parse({
      formatVersion: 1,
      requestId: 'd971f95d-91f0-4809-975a-dcaa416d180a',
      methodVersion: 'v2.4',
      model: 'fixture-not-live',
      startedAt: '2026-11-04T00:00:00Z',
      finishedAt: '2026-11-04T00:02:00Z',
      groups: ['叶片气孔'],
      traces: [
        {
          id: 1,
          groupName: '叶片气孔',
          phase: 'review',
          direction: 'followup',
          tool: 'read_public',
          ...captured(),
          status: 'success',
          createdAt: '2026-11-04T00:01:00Z',
        },
      ],
      reports: [
        {
          group: '叶片气孔',
          report: {
            candidates: [
              candidate({
                evidence: [{ ...candidate().evidence[0]!, tablesRead: false }],
                facts: [{ field: 'budget', value: '公告正文预算10万元', evidenceIds: ['e1'] }],
              }),
            ],
            summary: '虚构待补路线报告',
            gaps: [],
            checks: [],
            reviewed: false,
          },
        },
      ],
    });

  it.each([
    ['http://legacy.edu.cn/?id=12', true],
    ['https://public.edu.cn/search?q=仪器', true],
    ['javascript:alert(1)', false],
    ['data:text/html,test', false],
    ['file:///test', false],
    ['ftp://public.edu.cn/file', false],
    ['https://name:password@public.edu.cn/notice', false],
    ['https://', false],
  ])('validates reference URL %s without executing or fetching it', (url, expected) => {
    expect(acquisitionPublicUrlSchema.safeParse(url).success).toBe(expected);
  });
  it('accepts independently read body facts without claiming tables were read', async () => {
    await expect(validateAcquisitionUpload(upload())).resolves.toBeUndefined();
  });
  it('allows a real HTTP search page as a pending candidate without original facts', async () => {
    const body = upload();
    const c = body.reports[0]!.report.candidates[0]!;
    const url = 'http://legacy.edu.cn/search?q=仪器';
    c.canonicalUrl = url;
    c.evidence[0]!.url = url;
    c.evidence[0]!.kind = 'index';
    c.facts = [];
    c.unknowns = ['出处待查；原文尚未定位'];
    Object.assign(body.traces[0]!, captured(url, 'entry'));
    await expect(validateAcquisitionUpload(body)).resolves.toBeUndefined();
    expect(assessReport('叶片气孔', body.reports[0]!.report, [])).toMatchObject({
      complete: false,
    });
  });
  it('accepts facts supported by search snippets in the common validation path', async () => {
    const body = upload();
    body.reports[0]!.report.candidates[0]!.evidence[0]!.kind = 'index';
    body.traces[0]!.tool = 'search_public';
    Object.assign(body.traces[0]!, captured(undefined, 'index'));
    await expect(validateAcquisitionUpload(body)).resolves.toBeUndefined();
  });
  it('accepts facts discovered in discover phase without requiring separate review trace', async () => {
    const body = upload();
    body.traces[0]!.phase = 'discover';
    await expect(validateAcquisitionUpload(body)).resolves.toBeUndefined();
  });
  function uploadWithSnippet(fact: AcquisitionCandidate['facts'][number], quote: string) {
    const body = upload();
    const row = body.reports[0]!.report.candidates[0]!;
    row.facts = [fact];
    Object.assign(row.evidence[0]!, { kind: 'index', summary: quote });
    const record = captured(undefined, 'index');
    record.output.source.quote = quote;
    Object.assign(body.traces[0]!, record, { tool: 'search_public' });
    return body;
  }

  it.each<[string, AcquisitionCandidate['facts'][number], string, string]>([
    [
      '分档与文字金额冲突',
      { field: 'budget', value: '100元', amountWan: 99, evidenceIds: ['e1'] },
      '采购预算100元。',
      '预算分档金额',
    ],
    [
      '文字金额与证据冲突',
      { field: 'budget', value: '999万元', amountWan: 999, evidenceIds: ['e1'] },
      '发布日期：2026-11-09。采购预算：10万元。',
      '出处明确列出的预算金额不一致',
    ],
    [
      '把合同额填成预算',
      { field: 'budget', value: '合同额3337万元', amountWan: 3337, evidenceIds: ['e1'] },
      '合同金额3337万元。',
      '不能填为采购预算',
    ],
    [
      '改掉金额口径文字后仍不能把成交额填作预算',
      { field: 'budget', value: '3337万元', amountWan: 3337, evidenceIds: ['e1'] },
      '成交金额3337万元。',
      '不能作为采购预算依据',
    ],
    [
      '区间不可取均值分档',
      { field: 'budget', value: '估算40–60万元', amountWan: 50, evidenceIds: ['e1'] },
      '设备预算暂估40–60万元。',
      '预算分档金额',
    ],
    [
      '截止文字和排序日期冲突',
      {
        field: 'deadline',
        value: '2026-11-20 09:00（投标截止）',
        date: '2026-11-19',
        evidenceIds: ['e1'],
      },
      '投标截止时间：2026-11-20 09:00。',
      '截止日期与截止时间文字不一致',
    ],
    [
      '截止与公告日期冲突',
      {
        field: 'deadline',
        value: '2026-11-19 09:00（投标截止）',
        date: '2026-11-19',
        evidenceIds: ['e1'],
      },
      '投标截止时间：2026-11-20 09:00。开标时间：2026-11-21 09:00。',
      '截止日期与所引出处不一致',
    ],
    [
      '仅有开标时间却填为投标截止',
      {
        field: 'deadline',
        value: '2026-11-10 09:00（投标截止）',
        date: '2026-11-10',
        evidenceIds: ['e1'],
      },
      '投标截止时间另行通知。原文另载：2026-11-10 09:00截止开标。',
      '所引出处只注明开标时间',
    ],
    [
      '把开标截止时间用作投标截止',
      {
        field: 'deadline',
        value: '2026-11-10 09:00（开标截止时间）',
        date: '2026-11-10',
        evidenceIds: ['e1'],
      },
      '开标截止时间：2026-11-10 09:00。',
      '不能填为投标或报价截止时间',
    ],
    [
      '不因原文出现开标截止时间字样便当成投标截止',
      {
        field: 'deadline',
        value: '2026-11-10 09:00（投标截止）',
        date: '2026-11-10',
        evidenceIds: ['e1'],
      },
      '开标截止时间：2026-11-10 09:00。',
      '所引出处只注明开标时间',
    ],
    [
      '将领购时间用作截止',
      {
        field: 'deadline',
        value: '2026-11-10 09:00（领购截止时间）',
        date: '2026-11-10',
        evidenceIds: ['e1'],
      },
      '领购截止时间：2026-11-10 09:00。',
      '不能填为投标或报价截止时间',
    ],
    [
      '将成交标成在招',
      { field: 'stage', value: 'open', evidenceIds: ['e1'] },
      '成交公告：供应商乙成交。',
      '不能作为招标中的依据',
    ],
  ])('rejects %s', async (_label, fact, quote, reason) => {
    await expect(validateAcquisitionUpload(uploadWithSnippet(fact, quote))).rejects.toThrow(reason);
  });

  it.each<[AcquisitionCandidate['facts'][number], string]>([
    [
      { field: 'budget', value: '人民币100元', amountWan: 0.01, evidenceIds: ['e1'] },
      '发布日期：2026-11-09。采购预算：人民币100元。',
    ],
    [{ field: 'budget', value: '40至60万元', evidenceIds: ['e1'] }, '采购预算40至60万元。'],
    [
      { field: 'budget', value: '第1包40万元', amountWan: 40, evidenceIds: ['e1'] },
      '2026-11-09发布。项目预算100万元，第1包40万元。',
    ],
    [
      { field: 'budget', value: '第1包40万元', amountWan: 40, evidenceIds: ['e1'] },
      '项目总预算100万元。',
    ],
    [
      {
        field: 'deadline',
        value: '2026-11-20 09:00（投标截止）',
        date: '2026-11-20',
        evidenceIds: ['e1'],
      },
      '投标截止时间：11月20日 09:00。开标时间：11月21日 09:00。',
    ],
    [
      {
        field: 'deadline',
        value: '2026-11-20（投标截止）',
        date: '2026-11-20',
        evidenceIds: ['e1'],
      },
      '原定投标截止时间：2026-11-10，延期至2026-11-20。',
    ],
    [
      { field: 'stage', value: 'open', evidenceIds: ['e1'] },
      '公开招标采购项目，后续请关注中标公告。',
    ],
  ])('keeps supported or safely unranked snippet facts %j', async (fact, quote) => {
    await expect(
      validateAcquisitionUpload(uploadWithSnippet(fact, quote)),
    ).resolves.toBeUndefined();
  });

  it('requires original or attachment evidence for key specs, core matches and hard exclusions', async () => {
    const body = uploadWithSnippet(
      { field: 'stage', value: 'open', evidenceIds: ['e1'] },
      '采购公告：关键配置为便携式。',
    );
    const row = body.reports[0]!.report.candidates[0]!;
    row.productFit = 'core_match';
    await expect(validateAcquisitionUpload(body)).rejects.toThrow('核心匹配须有');
    row.keySpecs = { text: '便携式', evidenceIds: ['e1'] };
    await expect(validateAcquisitionUpload(body)).rejects.toThrow('核心参数须引用已读取');
    delete row.keySpecs;
    delete row.productFit;
    row.exclusionFlags = [{ code: 'import_restricted', basis: '只允许国产', evidenceIds: ['e1'] }];
    await expect(validateAcquisitionUpload(body)).rejects.toThrow('限国产排除依据须引用已读取');
  });

  it('rejects missing check references and trace times outside the run', async () => {
    const body = upload();
    body.reports[0]!.report.checks.push({
      group: '叶片气孔',
      direction: 'tender',
      traceIds: [999],
      adjustmentTraceIds: [],
      relevant: true,
      note: '',
    });
    await expect(validateAcquisitionUpload(body)).rejects.toThrow('工具记录999不存在');
    const badTime = upload();
    badTime.traces[0]!.createdAt = '2026-11-04T00:03:00Z';
    await expect(validateAcquisitionUpload(badTime)).rejects.toThrow('时间须在本轮研究起止时间内');
  });

  it('keeps researchMode optional so a historical payload hash stays stable', () => {
    const parsed = upload();
    expect(parsed.researchMode).toBeUndefined();
    expect(JSON.stringify(parsed)).not.toContain('researchMode');
    const raw = {
      ...parsed,
      researchMode: 'elt' as const,
    };
    expect(acquisitionUploadSchema.parse(raw).researchMode).toBe('elt');
    expect(acquisitionUploadSchema.parse({ ...raw, researchMode: 'hand_search' }).researchMode).toBe(
      'hand_search',
    );
    expect(acquisitionUploadSchema.safeParse({ ...raw, researchMode: 'stage2-elt' }).success).toBe(
      false,
    );
    expect(acquisitionResearchMode(undefined)).toBe('hand_search');
    expect(acquisitionResearchMode('elt')).toBe('elt');
    expect(acquisitionResearchMode('gpt')).toBe('hand_search');
  });
});
describe('public acquisition identity and continuation', () => {
  it('same buyer/project/package/round merges across titles and URLs, with separate demand items', async () => {
    const first = candidate(),
      next = candidate({
        title: '更正标题',
        canonicalUrl: 'https://another.edu.cn/repost',
        demands: [{ name: '第二需求', group: '冠层结构与光', basis: '跨用途' }],
      });
    expect(await identity(first)).toEqual(await identity(next));
    const result = mergeObservation(first, next, true);
    expect(result.kind).toBe('changed');
    expect(result.payload.demands).toHaveLength(2);
  });
  it('packages and rounds remain distinct; project count stays one', async () => {
    const a = await identity(candidate()),
      b = await identity(candidate({ packageNo: '02' })),
      c = await identity(candidate({ roundKey: 'https://public.edu.cn/notice/2' }));
    expect(a.projectKey).toBe(b.projectKey);
    expect(a.key).not.toBe(b.key);
    expect(a.key).not.toBe(c.key);
  });
  it('unknown project numbers do not force-merge similar names', async () => {
    expect((await identity(candidate({ projectNo: null }))).key).not.toBe(
      (
        await identity(
          candidate({ projectNo: null, canonicalUrl: 'https://public.edu.cn/notice/2' }),
        )
      ).key,
    );
  });
  it('a new checking date alone does not create factual changes', () => {
    expect(mergeObservation(candidate(), candidate(), true).kind).toBe('unchanged');
    expect(mergeObservation(candidate(), candidate(), false).kind).toBe('unverified');
  });
  it('adds evidence without calling it a fact change', () => {
    expect(
      mergeObservation(
        candidate(),
        candidate({ evidence: [{ ...candidate().evidence[0]!, summary: '新补证' }] }),
        true,
      ).kind,
    ).toBe('evidence');
  });
  it('failed followup and unknown values never erase established facts', () => {
    const first = candidate({ facts: [{ field: 'quantity', value: '1台', evidenceIds: ['e1'] }] });
    expect(mergeObservation(first, candidate(), false).payload.facts).toEqual(first.facts);
  });
  it('keeps new public fields on continuation and detects contact or specification changes', () => {
    const first = candidate({
      region: { province: '江苏省', city: '南京市', subject: 'buyer', evidenceIds: ['e1'] },
      contacts: [
        {
          organization: '测试大学',
          role: 'project',
          name: '测试联系人',
          phone: '025-00000000',
          email: 'public@example.org',
          evidenceIds: ['e1'],
        },
      ],
      suppliers: [
        {
          name: '测试供应商',
          role: 'winner',
          scope: '第1包',
          awardAmount: '人民币85万元（含税）',
          evidenceIds: ['e1'],
        },
      ],
      keySpecs: { text: '便携式，原文允许进口', evidenceIds: ['e1'] },
    });
    const unchanged = mergeObservation(first, candidate({ contacts: [], suppliers: [] }), true);
    expect(unchanged.kind).toBe('unchanged');
    expect(unchanged.payload).toMatchObject({
      region: first.region,
      contacts: first.contacts,
      suppliers: first.suppliers,
      keySpecs: first.keySpecs,
    });
    const next = candidate({
      contacts: [{ ...first.contacts![0]!, phone: '025-00000001', email: undefined }],
      keySpecs: { text: '改为固定式', evidenceIds: ['e1'] },
    });
    const changed = mergeObservation(first, next, true);
    expect(changed.kind).toBe('changed');
    expect(changed.payload.contacts).toHaveLength(1);
    expect(changed.payload.contacts![0]).toMatchObject({
      phone: '025-00000001',
      email: 'public@example.org',
    });
    const sameFactsNewSource = structuredClone(first);
    sameFactsNewSource.contacts![0]!.evidenceIds = ['another'];
    expect(mergeObservation(first, sameFactsNewSource, true).kind).toBe('unchanged');
  });
  it('older notices do not reopen a completed round', () => {
    const old = candidate({
      facts: [
        { field: 'stage', value: 'result', evidenceIds: ['e1'] },
        { field: 'publishedAt', value: '2026-11-03', evidenceIds: ['e1'] },
      ],
    });
    const next = candidate({
      facts: [
        { field: 'stage', value: 'open', evidenceIds: ['e1'] },
        { field: 'publishedAt', value: '2026-10-30', evidenceIds: ['e1'] },
      ],
    });
    expect(
      mergeObservation(old, next, true).payload.facts.find((f) => f.field === 'stage')?.value,
    ).toBe('result');
  });
  it('canonicalizes tracking but retains meaningful project query parameters', () => {
    expect(canonicalUrl('https://public.edu.cn/?id=12&utm_source=test#x')).toBe(
      'https://public.edu.cn/?id=12',
    );
  });
});
describe('evidence and coverage boundaries', () => {
  it('requires real original evidence for new fields and preserves their typed structure', () => {
    const extra = candidate({
      region: { province: '江苏省', subject: 'buyer', evidenceIds: ['e1'] },
      contacts: [
        { organization: '测试大学', role: 'buyer', phone: '025-00000000', evidenceIds: ['e1'] },
      ],
      suppliers: [
        {
          name: '测试供货方',
          role: 'winner',
          scope: '第1包',
          awardAmount: '人民币85万元',
          evidenceIds: ['e1'],
        },
      ],
      keySpecs: { text: '便携式', evidenceIds: ['e1'] },
      productFit: 'core_match',
      exclusionFlags: [{ code: 'import_restricted', basis: '原文明确限国产', evidenceIds: ['e1'] }],
      facts: [
        {
          field: 'budget',
          value: '人民币90万元（第1包）',
          amountWan: 90,
          evidenceIds: ['e1'],
        },
        {
          field: 'deadline',
          value: '投标截止2026-11-20',
          date: '2026-11-20',
          evidenceIds: ['e1'],
        },
      ],
    });
    expect(acquisitionCandidateSchema.parse(extra)).toMatchObject(extra);
    expect(
      acquisitionCandidateSchema.safeParse({
        ...extra,
        contacts: [{ organization: '测试大学', role: 'buyer', evidenceIds: ['e1'] }],
      }).success,
    ).toBe(false);
    expect(
      acquisitionCandidateSchema.safeParse({
        ...extra,
        region: { ...extra.region, evidenceIds: [] },
      }).success,
    ).toBe(false);
    const noPriority = { ...extra };
    delete noPriority.priority;
    expect(acquisitionCandidateSchema.safeParse(noPriority).success).toBe(true);
    const read: AcquisitionTrace = {
      id: 1,
      runId: 1,
      groupName: '叶片气孔',
      phase: 'review',
      direction: 'tender',
      tool: 'read_public',
      ...captured(extra.canonicalUrl),
      status: 'success',
      createdAt: '2026-11-04',
    };
    expect(() => validateEvidence(extra, [read])).not.toThrow();
    expect(() => validateEvidence(extra, [{ ...read, tool: 'search_public' }])).toThrow(
      '证据类型不一致',
    );
    extra.contacts![0]!.evidenceIds = ['missing'];
    expect(() => validateEvidence(extra, [read])).toThrow('不存在');
  });
  it('accepts the actual stage values and rejects prose stage labels', () => {
    expect(
      acquisitionFactSchema.safeParse({ field: 'stage', value: 'result', evidenceIds: ['e1'] })
        .success,
    ).toBe(true);
    const invalid = acquisitionFactSchema.safeParse({
      field: 'stage',
      value: '成交结果公告',
      evidenceIds: ['e1'],
    });
    expect(invalid.success).toBe(false);
    if (!invalid.success) expect(invalid.error.issues[0]!.message).toContain('公告阶段');
    expect(
      acquisitionFactSchema.safeParse({
        field: 'qualification',
        value: '成交供应商待核',
        evidenceIds: ['e1'],
      }).success,
    ).toBe(true);
  });
  const trace: AcquisitionTrace = {
    id: 1,
    runId: 1,
    groupName: '叶片气孔',
    phase: 'discover',
    direction: 'tender',
    tool: 'search_public',
    ...captured(undefined, 'index'),
    status: 'success',
    createdAt: '2026-11-04',
  };
  it('search traces can provide facts when backed by a successful trace', () => {
    expect(() =>
      validateEvidence(
        candidate({
          evidence: [{ ...candidate().evidence[0]!, kind: 'index', tablesRead: false }],
          facts: [{ field: 'budget', value: '10万元', evidenceIds: ['e1'] }],
        }),
        [trace],
      ),
    ).not.toThrow();
  });
  it('facts explicitly read in the original body do not require a fabricated table flag', () => {
    expect(() =>
      validateEvidence(
        candidate({
          evidence: [{ ...candidate().evidence[0]!, tablesRead: false }],
          facts: [{ field: 'quantity', value: '1台', evidenceIds: ['e1'] }],
        }),
        [{ ...trace, ...captured(), tool: 'read_public' }],
      ),
    ).not.toThrow();
  });
  it('route names without actual queries are not completed coverage', () => {
    const report: AcquisitionReport = {
      candidates: [],
      summary: '',
      gaps: [],
      checks: [],
      reviewed: true,
    };
    expect(coverageGaps(report, [], ['叶片气孔'])).toHaveLength(5);
  });
  it('counts shared queries only when explicitly referenced for the same business direction', () => {
    const directions = ['intent', 'tender', 'early', 'result', 'channel'] as const;
    const traces: AcquisitionTrace[] = directions.map((direction, i) => ({
      ...trace,
      id: i + 1,
      direction,
      input: { query: `site:public.edu.cn 气孔导度 ${direction}` },
    }));
    const report: AcquisitionReport = {
      candidates: [],
      summary: '',
      gaps: [],
      reviewed: true,
      checks: directions.map((direction, i) => ({
        group: '冠层结构与光',
        direction,
        traceIds: [i + 1],
        relevant: true,
        adjustmentTraceIds: [],
        note: '同一公告包含两组需求，共用实际检索记录',
      })),
    };
    expect(coverageGaps(report, traces, ['冠层结构与光'])).toEqual([]);
    report.checks[0]!.traceIds = [2];
    expect(coverageGaps(report, traces, ['冠层结构与光'])).toEqual(['采购意向缺实际查询']);
    report.checks[0]!.traceIds = [1];
    report.checks[0]!.relevant = false;
    expect(coverageGaps(report, traces, ['冠层结构与光'])).toEqual(['采购意向无有效结果且未调整']);
    traces.push({ ...traces[0]!, id: 6, input: { query: '气孔导度 intent', adjustment: true } });
    report.checks[0]!.adjustmentTraceIds = [6];
    expect(coverageGaps(report, traces, ['冠层结构与光'])).toEqual([]);
  });
  it('shared original review needs no extra search, while snippets and review flags remain incomplete', () => {
    const report: AcquisitionReport = {
      candidates: [candidate()],
      summary: '',
      gaps: [],
      checks: [],
      reviewed: true,
    };
    const reading = {
      ...trace,
      tool: 'read_public',
      phase: 'review',
      input: { url: candidate().canonicalUrl },
    };
    expect(assessReport('冠层结构与光', report, [reading]).gaps).toHaveLength(5);
    const gaps = assessReport('冠层结构与光', report, [trace]).gaps;
    expect(gaps).toContain('缺独立复核的实际记录');
    expect(gaps).toContain('1项候选尚缺原文读取记录，保留为待核线索');
  });

  it('finishes an empty ELT group and still requires hand-search coverage', () => {
    const report: AcquisitionReport = {
      candidates: [],
      summary: '',
      gaps: [],
      checks: [],
      reviewed: false,
    };
    expect(assessReport('叶片气孔', report, [], 'elt')).toEqual({ complete: true, gaps: [] });
    const hand = assessReport('叶片气孔', report, []);
    expect(hand).toEqual(assessReport('叶片气孔', report, [], 'hand_search'));
    expect(hand.complete).toBe(false);
    expect(hand.gaps).toContain('未完成独立复核');
    expect(hand.gaps).toContain('采购意向缺实际查询');
  });

  it('keeps ELT partial for missing review, missing originals, or report gaps only', () => {
    const report: AcquisitionReport = {
      candidates: [candidate()],
      summary: '',
      gaps: [],
      checks: [],
      reviewed: true,
    };
    const reading: AcquisitionTrace = {
      ...trace,
      phase: 'review',
      tool: 'read_public',
      direction: 'followup',
      input: { url: candidate().canonicalUrl },
    };
    expect(assessReport('叶片气孔', report, [reading], 'elt')).toEqual({ complete: true, gaps: [] });
    const unread = assessReport('叶片气孔', report, [{ ...trace, phase: 'review' }], 'elt');
    expect(unread.complete).toBe(false);
    expect(unread.gaps).toEqual(['1项候选尚缺原文读取记录，保留为待核线索']);
    expect(assessReport('叶片气孔', { ...report, reviewed: false }, [reading], 'elt').gaps).toEqual([
      '未完成独立复核',
    ]);
    const surfaced = assessReport(
      '叶片气孔',
      { ...report, candidates: [], gaps: ['缺有效详页链接，未导出：示例'] },
      [],
      'elt',
    );
    expect(surfaced.gaps).toEqual(['缺有效详页链接，未导出：示例']);
    expect(surfaced.complete).toBe(false);
  });
});

describe('versioned method and catalog resources', () => {
  it('has 123 source items, 33 unique groups, and exact packaged source hashes', () => {
    const root = new URL('../../api/src/modules/acquisition/resources/v2.4/', import.meta.url);
    for (const file of manifest.files)
      expect(
        createHash('sha256')
          .update(readFileSync(new URL(file.file, root)))
          .digest('hex'),
      ).toBe(file.sha256);
    expect(groups).toHaveLength(33);
    expect(JSON.parse(readFileSync(new URL('catalog.json', root), 'utf8')).产品).toHaveLength(123);
    expect(method).toBe(readFileSync(new URL('method.md', root), 'utf8').replace(/^\uFEFF/, ''));
    expect(task).toBe(readFileSync(new URL('task.md', root), 'utf8').replace(/^\uFEFF/, ''));
  });
});

describe('acquisition identity and evidence regression', () => {
  it('preserves router paths but removes ordinary page anchors', async () => {
    const a = candidate({
      projectNo: null,
      canonicalUrl: 'https://public.edu.cn/#/purchase/detail/1',
    });
    const b = { ...a, canonicalUrl: 'https://public.edu.cn/#/purchase/detail/2' };
    expect((await identity(a)).key).not.toBe((await identity(b)).key);
    expect(canonicalUrl('https://public.edu.cn/notice/1#table')).toBe(
      'https://public.edu.cn/notice/1',
    );
  });
  it('retains evidence with different raw URLs and remaps equivalent local IDs', () => {
    const a = candidate({ facts: [{ field: 'budget', value: '10万元', evidenceIds: ['e1'] }] });
    const b = structuredClone(a);
    b.evidence[0]!.id = 'new-id';
    b.facts[0]!.evidenceIds = ['new-id'];
    const same = mergeObservation(a, b, true).payload;
    expect(same.facts[0]!.evidenceIds).toEqual(['e1']);
    b.evidence[0]!.url += '?utm_source=b';
    const different = mergeObservation(a, b, true).payload;
    expect(different.evidence).toHaveLength(2);
    expect(different.evidence.some((e) => e.id === different.facts[0]!.evidenceIds[0])).toBe(true);
  });
  it('upgrades an index reading to original without losing its stable evidence ID', () => {
    const a = candidate({
      evidence: [{ ...candidate().evidence[0]!, kind: 'index', tablesRead: false }],
    });
    const b = candidate({ evidence: [{ ...candidate().evidence[0]!, id: 'new-id', traceId: 2 }] });
    const merged = mergeObservation(a, b, true);
    expect(merged.kind).toBe('evidence');
    expect(merged.payload.evidence[0]).toMatchObject({ id: 'e1', kind: 'original', traceId: 2 });
    const reread = mergeObservation(
      merged.payload,
      { ...merged.payload, evidence: [{ ...merged.payload.evidence[0]!, traceId: 3 }] },
      true,
    );
    expect(reread.kind).toBe('unchanged');
    expect(reread.payload.evidence[0]!.traceId).toBe(3);
  });
  it('compares actual dates rather than Chinese strings and preserves stronger facts', () => {
    const a = candidate({
      facts: [
        { field: 'publishedAt', value: '2026年9月20日', evidenceIds: ['e1'] },
        { field: 'budget', value: '10万元', evidenceIds: ['e1'] },
      ],
    });
    const b = candidate({
      facts: [
        { field: 'publishedAt', value: '2026年11月1日', evidenceIds: ['e1'] },
        { field: 'budget', value: '20万元', evidenceIds: ['e1'] },
      ],
    });
    expect(
      mergeObservation(a, b, true).payload.facts.find((f) => f.field === 'budget')?.value,
    ).toBe('20万元');
    b.evidence = [{ ...b.evidence[0]!, id: 'index-id', kind: 'index', summary: '新摘要' }];
    b.facts.forEach((f) => (f.evidenceIds = ['index-id']));
    const kept = mergeObservation(a, b, false).payload;
    expect(kept.facts.find((f) => f.field === 'budget')?.value).toBe('10万元');
    expect(kept.unknowns.join('')).toContain('新线索待核');
  });
  it('keeps lookup hints on a repeat upload and checks the displayed title against the captured title', () => {
    const c = candidate({ lookupQuery: '采购单位 设备' });
    c.evidence[0]!.sourceTitle = '实际公告标题';
    const read: AcquisitionTrace = {
      id: 1,
      runId: 0,
      groupName: '叶片气孔',
      phase: 'discover',
      direction: 'tender',
      tool: 'read_public',
      status: 'success',
      createdAt: '2026-11-04',
      ...captured(),
    };
    expect(() => validateEvidence(c, [read])).toThrow('标题与出处记录不一致');
    Object.assign(read.output.source as object, { sourceTitle: '实际公告标题' });
    expect(() => validateEvidence(c, [read])).not.toThrow();
    const added = mergeObservation(candidate(), c, false);
    expect(added.kind).toBe('evidence');
    const next = candidate();
    next.evidence[0]!.traceId = 2;
    const repeated = mergeObservation(added.payload, next, true).payload;
    expect(repeated.lookupQuery).toBe(c.lookupQuery);
    expect(repeated.evidence[0]?.sourceTitle).toBe(c.evidence[0]?.sourceTitle);
  });

  it('blocks invented main URLs, inaccessible primary links and a tender presented as an award', () => {
    const notice = 'https://wzzbcgzx.zqu.edu.cn/info/1231/49371.htm';
    const result = 'https://wzzbcgzx.zqu.edu.cn/info/1261/49501.htm';
    const bad = 'https://www.zqu.edu.cn/info/1066/31201.htm';
    const c = candidate({ canonicalUrl: notice });
    c.evidence[0]!.url = notice;
    const read: AcquisitionTrace = {
      id: 1,
      runId: 0,
      groupName: '叶片气孔',
      phase: 'discover',
      direction: 'tender',
      tool: 'read_public',
      status: 'success',
      createdAt: '2026-11-04',
      ...captured(notice, 'original', '肇庆学院采购项目竞价公告'),
    };
    expect(() => validateEvidence({ ...c, canonicalUrl: bad }, [read])).toThrow('主链接');
    expect(() => validateEvidence(c, [{ ...read, output: { url: notice } }])).toThrow(
      '实际出处记录',
    );
    const pending = candidate({
      canonicalUrl: notice,
      evidence: [{ ...c.evidence[0]!, kind: 'index', tablesRead: false }],
    });
    const snippet = captured(notice, 'index');
    Object.assign(snippet.output.source, { state: 'missing', httpStatus: 404 });
    expect(() =>
      validateEvidence(pending, [{ ...read, ...snippet, tool: 'search_public' }]),
    ).toThrow('失效链接');
    c.facts = [{ field: 'stage', value: 'result', evidenceIds: ['e1'] }];
    expect(() => validateEvidence(c, [read])).toThrow('采购公告不能');
    c.canonicalUrl = c.evidence[0]!.url = result;
    expect(() =>
      validateEvidence(c, [{ ...read, ...captured(result, 'original', '肇庆学院竞价结果详情') }]),
    ).not.toThrow();
    const fakeRootQuery = 'http://www.ccgp.gov.cn/?q=cnnp-qinshan-dry-wet';
    const faked = candidate({
      canonicalUrl: fakeRootQuery,
      evidence: [{ ...c.evidence[0]!, url: fakeRootQuery, kind: 'index', tablesRead: false }],
    });
    expect(() =>
      validateEvidence(faked, [{ ...read, ...captured(fakeRootQuery, 'index'), tool: 'search_public' }]),
    ).toThrow('根路径拼接了查询参数');
    expect(() =>
      validateEvidence(
        { ...faked, evidence: [{ ...faked.evidence[0]!, summary: '' }] },
        [{ ...read, ...captured(fakeRootQuery, 'entry'), tool: 'read_public' }],
      ),
    ).toThrow('根路径拼接了查询参数');
  });
});
