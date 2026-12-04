import { env } from 'cloudflare:workers';
import { beforeAll, describe, it, expect, vi } from 'vitest';
import { app } from '../../api/src/app';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { SessionRepository } from '../../api/src/db/repositories/account.repository';
import { AcquisitionService } from '../../api/src/modules/acquisition/acquisition.service';
import { groups } from '../../api/src/modules/acquisition/resources';
import type {
  AcquisitionCandidate,
  AcquisitionResearchPack,
  AcquisitionUpload,
  AcquisitionRunDetail,
} from '@ruiding/shared';

let admin: string, viewer: string, none: string;
async function account(admin = false, view = false, edit = false) {
  const name = `acquisition-${crypto.randomUUID()}`,
    now = new Date().toISOString();
  const r = await env.DB.prepare(
    `INSERT INTO account(username,username_normalized,display_name,password_algorithm,password_iterations,password_salt,password_hash,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at) VALUES(?,?,?,'pbkdf2-sha256',1,'s','h',?,1,0,?,?,?)`,
  )
    .bind(name, name, name, Number(admin), now, now, now)
    .run();
  const id = r.meta.last_row_id;
  if (view)
    await env.DB.prepare(
      "INSERT INTO account_permission(account_id,module,can_view,can_edit,can_archive,updated_at,updated_by_account_id) VALUES(?,'opportunity',1,?,0,?,?)",
    )
      .bind(id, Number(edit), now, id)
      .run();
  const token = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO session(account_id,token_hash,expires_at,absolute_expires_at,created_at,last_seen_at) VALUES(?,?,'2099-01-01','2099-01-01',?,?)",
  )
    .bind(id, await sha256Hex(token), now, now)
    .run();
  return `${SESSION_COOKIE_NAME}=${token}`;
}
function call(
  path: string,
  body?: unknown,
  cookie = admin,
  method?: string,
  origin = env.APP_ORIGIN,
) {
  return app.request(
    `https://localhost/api/v1/acquisition/${path}`,
    {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    env,
  );
}
const service = () => new AcquisitionService(env);
const source = () => ({
  accountId: null,
  requestId: crypto.randomUUID(),
  ipHash: null,
  createdAt: new Date().toISOString(),
});
const groupNames = groups.slice(0, 3);
function captured(
  url: string,
  kind: 'original' | 'index' | 'entry' = 'original',
  quote = '虚构原文证据',
) {
  return {
    input: {
      url,
      sourceRecordId: crypto.randomUUID(),
      ...(kind === 'index' ? { query: '虚构搜索' } : {}),
    },
    output: {
      source: {
        requestedUrl: url,
        url,
        kind,
        state: 'ok',
        httpStatus: 200,
        title: '虚构公告',
        quote,
      },
    },
  };
}
// Synthetic public evidence exercises import behavior; no live search or model calls.
function fixture(projectNo = crypto.randomUUID(), selectedGroups = groupNames): AcquisitionUpload {
  const traces: AcquisitionUpload['traces'] = [];
  const reports: AcquisitionUpload['reports'] = [];
  let next = 1;
  for (const group of selectedGroups) {
    const checks: AcquisitionUpload['reports'][number]['report']['checks'] = [];
    for (const direction of [
      'product',
      'intent',
      'tender',
      'early',
      'result',
      'channel',
    ] as const) {
      const id = next++;
      traces.push({
        id,
        groupName: group,
        phase: 'discover',
        direction,
        tool: 'search_public',
        input: { query: `${group} ${direction}` },
        output: { items: [] },
        status: 'success',
        createdAt: '2026-11-04T00:01:00.000Z',
      });
      checks.push({
        group,
        direction,
        traceIds: [id],
        adjustmentTraceIds: [],
        relevant: true,
        note: '仅测试覆盖记录',
      });
    }
    for (const host of ['www.ccgp.gov.cn', 'www.ggzy.gov.cn'])
      traces.push({
        id: next++,
        groupName: group,
        phase: 'review',
        direction: 'source',
        tool: 'search_public',
        input: { query: `site:${host} ${group}` },
        output: { items: [] },
        status: 'success',
        createdAt: '2026-11-04T00:02:00.000Z',
      });
    const traceId = next++;
    traces.push({
      id: traceId,
      groupName: group,
      phase: 'review',
      direction: 'followup',
      tool: 'read_public',
      ...captured('https://public.edu.cn/notice/1'),
      status: 'success',
      createdAt: '2026-11-04T00:03:00.000Z',
    });
    const c: AcquisitionCandidate = {
      kind: 'procurement',
      buyer: '虚构验收大学',
      role: '采购人',
      title: '虚构采购验收',
      projectNo,
      packageNo: '01',
      roundKey: 'https://public.edu.cn/notice/1',
      canonicalUrl: 'https://public.edu.cn/notice/1',
      previousCandidateId: null,
      relationEvidenceId: null,
      demands: [{ name: `${group}测试仪器`, group, basis: '虚构测试用途' }],
      facts: [{ field: 'quantity', value: '1台', evidenceIds: ['e'] }],
      evidence: [
        {
          id: 'e',
          traceId,
          url: 'https://public.edu.cn/notice/1',
          location: '第1页表格',
          summary: '虚构原文证据',
          kind: 'original',
          tablesRead: true,
        },
      ],
      judgment: '虚构测试判断',
      unknowns: ['真实适配未验证'],
      nextSteps: ['人工核对技术文件'],
      priority: 'evidence_needed',
    };
    reports.push({
      group,
      report: { candidates: [c], summary: '虚构测试报告', gaps: [], checks, reviewed: true },
    });
  }
  return {
    formatVersion: 1,
    requestId: crypto.randomUUID(),
    methodVersion: 'v2.4',
    model: 'fixture-not-live',
    startedAt: '2026-11-04T00:00:00.000Z',
    finishedAt: '2026-11-04T00:04:00.000Z',
    groups: selectedGroups,
    traces,
    reports,
  };
}
function eltUpload(anomaly = '', original = true): AcquisitionUpload {
  const projectNo = crypto.randomUUID();
  const url = 'https://public.edu.cn/notice/elt';
  const selected = ['叶片气孔', '冠层结构与光'];
  const read = captured(url, original ? 'original' : 'index');
  const candidate: AcquisitionCandidate = {
    kind: 'procurement',
    buyer: `ELT-${crypto.randomUUID()}`,
    role: '采购人',
    title: 'ELT虚构采购',
    projectNo,
    packageNo: '01',
    roundKey: url,
    canonicalUrl: url,
    previousCandidateId: null,
    relationEvidenceId: null,
    demands: [{ name: '叶片气孔测试仪器', group: '叶片气孔', basis: '虚构测试用途' }],
    facts: original ? [{ field: 'quantity', value: '1台', evidenceIds: ['e'] }] : [],
    evidence: [
      {
        id: 'e',
        traceId: 1,
        url,
        location: '第1页表格',
        summary: '虚构原文证据',
        kind: original ? 'original' : 'index',
        tablesRead: original,
      },
    ],
    judgment: '虚构测试判断',
    unknowns: ['真实适配未验证'],
    nextSteps: ['人工核对技术文件'],
    priority: 'evidence_needed',
  };
  return {
    formatVersion: 1,
    requestId: crypto.randomUUID(),
    methodVersion: 'v2.4',
    model: 'fixture-not-live',
    researchMode: 'elt',
    startedAt: '2026-11-04T00:00:00.000Z',
    finishedAt: '2026-11-04T00:04:00.000Z',
    groups: selected,
    traces: [
      {
        id: 1,
        groupName: '叶片气孔',
        phase: 'review',
        direction: 'followup',
        tool: original ? 'read_public' : 'search_public',
        ...read,
        status: 'success',
        createdAt: '2026-11-04T00:03:00.000Z',
      },
    ],
    reports: [
      {
        group: '叶片气孔',
        report: {
          candidates: [candidate],
          summary: 'ELT候选',
          gaps: [],
          checks: [],
          reviewed: true,
        },
      },
      {
        group: '冠层结构与光',
        report: {
          candidates: [],
          summary: 'ELT空组',
          gaps: anomaly ? [anomaly] : [],
          checks: [],
          reviewed: false,
        },
      },
    ],
  };
}
async function completeLedger() {
  return (await service().overview()).groups.map((group) => group.lastComplete);
}
beforeAll(async () => {
  admin = await account(true);
  viewer = await account(false, true);
  none = await account();
});

describe('local research upload', () => {
  it('checks re-observations before upload, keeps a separate real round in history, and separates shared sources', async () => {
    const buyer = '查重验收-' + crypto.randomUUID();
    const make = (title: string, roundKey: string, url = 'https://public.edu.cn/notice/1') => {
      const upload = fixture(undefined, groupNames.slice(0, 1));
      const candidate = upload.reports[0]!.report.candidates[0]!;
      Object.assign(candidate, { buyer, title, roundKey, canonicalUrl: url, projectNo: null });
      const evidence = candidate.evidence[0]!;
      evidence.url = url;
      const trace = upload.traces.find((t) => t.id === evidence.traceId)!;
      Object.assign(trace, captured(url));
      return { upload, candidate };
    };
    const first = make('试验设备采购', '2026-11-07');
    const uploaded = await service().upload(first.upload, source());
    const [old] = (await service().repo.list(1, 20, uploaded.id)).items;
    expect(old).toBeDefined();
    expect(old!.watched).toBe(false);
    const watchPath = `candidates/${old!.id}/watch`;
    const editor = await account(false, true, true);
    expect((await call(watchPath, { watched: true }, viewer, 'PUT')).status).toBe(403);
    expect((await call(watchPath, { watched: true }, editor, 'PUT', 'https://other.example')).status).toBe(403);
    expect((await call(watchPath, { watched: 'true' }, editor, 'PUT')).status).toBe(422);
    const repeated = await Promise.all([
      call(watchPath, { watched: true }, editor, 'PUT'),
      call(watchPath, { watched: true }, editor, 'PUT'),
    ]);
    expect(repeated.map((response) => response.status)).toEqual([200, 200]);
    const reader = await call(`candidates?runId=${uploaded.id}`, undefined, viewer);
    expect(await reader.json()).toMatchObject({ data: { items: [{ id: old!.id, watched: true }] } });
    const same = make('试验设备采购', '2026-11-08');
    const preview = await call('uploads/check', same.upload);
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({
      data: { items: [{ action: 'reviewed', candidateId: old!.id }] },
    });
    expect(await service().uploadReceipt(same.upload.requestId)).toBeNull();
    const observed = await service().upload(same.upload, source());
    expect((await service().repo.list(1, 20, observed.id)).items[0]?.id).toBe(old!.id);
    const unrelated = await service().upload(make('独立渠道事项', '2026-11-07').upload, source());
    expect((await service().repo.list(1, 20, unrelated.id)).items[0]?.id).not.toBe(old!.id);
    const possible = make('试验设备采购', '第2轮', 'https://public.edu.cn/notice/2');
    expect((await service().checkUpload(possible.upload)).items[0]?.action).toBe('needs_review');
    expect((await call('uploads', possible.upload)).status).toBe(422);
    const channel = make('SmartChem 渠道合作', '渠道-1');
    channel.candidate.kind = 'channel';
    const channelRun = await service().upload(channel.upload, source());
    const [existingChannel] = (await service().repo.list(1, 20, channelRun.id)).items;
    const alias = make('AMS SmartChem 中国区样机集成', '渠道-2', 'https://public.edu.cn/notice/2');
    alias.candidate.kind = 'channel';
    expect((await service().checkUpload(alias.upload)).items[0]).toMatchObject({
      action: 'needs_review',
      candidateId: existingChannel!.id,
    });
    const retender = make('试验设备采购（重新采购）', '第2轮', 'https://public.edu.cn/notice/2');
    retender.candidate.previousCandidateId = Number(old!.id);
    retender.candidate.relationEvidenceId = 'e';
    const retenderEvidence = retender.candidate.evidence[0]!;
    retenderEvidence.summary = '原项目终止，本公告为重新采购';
    Object.assign(
      retender.upload.traces.find((t) => t.id === retenderEvidence.traceId)!,
      captured(retenderEvidence.url, 'original', retenderEvidence.summary),
    );
    const renewed = await service().upload(retender.upload, source());
    const listing = await service().repo.list(1, 20, renewed.id);
    expect(listing.total).toBe(1);
    const latest = listing.items[0]!;
    expect(latest.id).not.toBe(old!.id);
    expect(latest.firstSeenAt).toBe(old!.firstSeenAt);
    expect(latest.watched).toBe(true);
    expect((await call(`candidates/${latest.id}/watch`, { watched: false }, editor, 'PUT')).status).toBe(200);
    expect((await service().repo.list(1, 20, renewed.id)).items[0]?.watched).toBe(false);
    const audit = await env.DB.prepare(
      "SELECT json_extract(after_json, '$.watched') AS watched FROM audit_log WHERE action='acquisition.watch' AND entity_id IN (?,?) ORDER BY id",
    ).bind(old!.id, latest.id).all();
    expect(audit.results).toEqual([{ watched: 1 }, { watched: 0 }]);
    expect(await service().repo.history(Number(latest.id))).toMatchObject([
      { candidateId: latest.id, payload: { roundKey: '第2轮' } },
      { candidateId: old!.id, payload: { roundKey: '2026-11-07' } },
      { candidateId: old!.id },
    ]);
  });
  it('requires session, module access and admin upload; rejects cross-origin writes', async () => {
    expect((await call('overview', undefined, '')).status).toBe(401);
    expect((await call('overview', undefined, none)).status).toBe(403);
    expect((await call('overview', undefined, viewer)).status).toBe(200);
    expect((await call('research-pack', undefined, viewer)).status).toBe(403);
    expect((await call('uploads', fixture(), viewer)).status).toBe(403);
    expect((await call('uploads', fixture(), admin, 'POST', 'https://other.example')).status).toBe(
      403,
    );
  });
  it('downloads method, product materials, result schema and real continuation context without starting research', async () => {
    const before = await service().repo.runs();
    const response = await call('research-pack');
    expect(response.status).toBe(200);
    const pack = ((await response.json()) as { data: AcquisitionResearchPack }).data;
    expect(pack.groups).toHaveLength(33);
    expect(pack.resultTemplate.groups).toHaveLength(33);
    expect(pack.resultTemplate.reports).toHaveLength(33);
    expect(pack.products).toHaveLength(123);
    expect(new Set((pack.products as { 用途组: string }[]).map((p) => p.用途组)).size).toBe(33);
    expect(pack.instructions).toContain('不需要每天重新下载');
    expect(pack.instructions).toContain('生成新的UUID');
    expect(pack.materials.method.length).toBeGreaterThan(100);
    expect(pack.resultSchema).toHaveProperty('properties');
    expect(pack.resultTemplate.traces).toEqual([]);
    expect(pack.sources.filter((s) => s.required)).toHaveLength(2);
    expect((await service().overview()).groups).toHaveLength(33);
    expect(await service().repo.runs()).toEqual(before);
    expect(pack.instructions).toContain('六批新增数据可合为一个JSON一起上传');
    expect(JSON.stringify(pack.resultSchema)).toContain('retender');
    expect(pack.instructions).toContain('逐条核对stage=open的候选');
    expect(pack.instructions).toContain('有明确时分时紧跟HH:mm');
  });
  it('uploads all 33 groups together or one actual group without a starter count', async () => {
    const body = fixture('UPLOAD-ALL-33', groups);
    const response = await call('uploads', body);
    expect(response.status).toBe(200);
    const receipt = ((await response.json()) as { data: { id: number; candidates: number } }).data;
    expect(receipt.candidates).toBe(1);
    expect((await service().repo.run(receipt.id))!.groups).toHaveLength(33);
    const rows = await service().repo.list(1, 20, receipt.id);
    expect((rows.items[0]!.payload as AcquisitionCandidate).demands).toHaveLength(33);
    expect(
      (await service().repo.traces(receipt.id)).filter((t) => t.tool === 'read_public'),
    ).toHaveLength(33);
    expect((await call('uploads', fixture('UPLOAD-ONE-GROUP', groups.slice(0, 1)))).status).toBe(
      200,
    );
  });
  it('uploads new public fields with stable evidence references and carries them into detail, history and future packs', async () => {
    const body = fixture('PUBLIC-FIELDS', groups.slice(0, 1));
    const c = body.reports[0]!.report.candidates[0]!;
    delete c.priority;
    c.region = { province: '江苏省', city: '南京市', subject: 'project', evidenceIds: ['e'] };
    c.contacts = [
      {
        organization: '虚构采购代理',
        role: 'agency',
        name: '虚构联系人',
        department: '项目部',
        phone: '025-00000000',
        email: 'public@example.org',
        evidenceIds: ['e'],
      },
    ];
    c.suppliers = [
      {
        name: '虚构中标商',
        role: 'winner',
        scope: '第1包，设备单价对应仪器每台',
        awardAmount: '人民币85万元（含税）',
        unitPrice: '人民币5万元/台（含税）',
        evidenceIds: ['e'],
      },
    ];
    c.keySpecs = { text: '便携式，允许进口，技术参数见附件', evidenceIds: ['e'] };
    c.productFit = 'core_match';
    c.exclusionFlags = [
      { code: 'import_restricted', basis: '虚构测试：原文明确限定国产', evidenceIds: ['e'] },
    ];
    c.facts.push(
      {
        field: 'budget',
        value: '人民币90万元（第1包）',
        amountWan: 90,
        evidenceIds: ['e'],
      },
      {
        field: 'deadline',
        value: '投标截止2026-11-20',
        date: '2026-11-20',
        evidenceIds: ['e'],
      },
      { field: 'stage', value: 'result', evidenceIds: ['e'] },
      { field: 'publishedAt', value: '2026-11-04', evidenceIds: ['e'] },
    );
    const response = await call('uploads', body);
    expect(response.status).toBe(200);
    const receipt = ((await response.json()) as { data: { id: number } }).data;
    const row = (await service().repo.list(1, 20, receipt.id)).items[0]!;
    const saved = row.payload as AcquisitionCandidate;
    expect(saved).toMatchObject({
      region: { province: '江苏省', city: '南京市' },
      contacts: [{ role: 'agency', email: 'public@example.org' }],
      suppliers: [{ awardAmount: '人民币85万元（含税）', unitPrice: '人民币5万元/台（含税）' }],
      keySpecs: { text: c.keySpecs.text },
      productFit: 'core_match',
      exclusionFlags: [{ code: 'import_restricted' }],
    });
    for (const item of [
      saved.region!,
      saved.contacts![0]!,
      saved.suppliers![0]!,
      saved.keySpecs!,
      saved.exclusionFlags![0]!,
    ]) {
      expect(item.evidenceIds).not.toContain('e');
      expect(item.evidenceIds.every((id) => saved.evidence.some((e) => e.id === id))).toBe(true);
    }
    const detail = await call(`candidates/${row.id}`, undefined, viewer);
    expect(detail.status).toBe(200);
    expect(await detail.text()).toContain('虚构采购代理');
    const pack = await service().researchPack();
    expect(pack.previous.find((p) => p.id === row.id)!.contacts).toEqual(saved.contacts);
    const candidateSchema = JSON.stringify(pack.resultSchema);
    for (const field of [
      'region',
      'contacts',
      'suppliers',
      'keySpecs',
      'productFit',
      'exclusionFlags',
      'amountWan',
      'date',
      'awardAmount',
      'unitPrice',
    ])
      expect(candidateSchema).toContain(`"${field}"`);

    const next = fixture('PUBLIC-FIELDS', groups.slice(0, 1));
    next.reports[0]!.report.candidates[0]!.contacts = [
      { ...c.contacts[0]!, phone: '025-00000001', email: undefined },
    ];
    const followup = await service().upload(next, source());
    const updated = (await service().repo.list(1, 20, followup.id)).items[0]!;
    expect(updated.id).toBe(row.id);
    expect(updated.lastChange).toBe('changed');
    expect((updated.payload as AcquisitionCandidate).contacts![0]).toMatchObject({
      phone: '025-00000001',
      email: 'public@example.org',
    });
    expect((updated.payload as AcquisitionCandidate).keySpecs).toEqual(saved.keySpecs);
    expect((await service().repo.history(Number(row.id))).length).toBe(2);
  });
  it('rejects missing evidence for all new public fields without saving a run', async () => {
    const before = await service().repo.runs();
    for (const field of ['region', 'contacts', 'suppliers', 'keySpecs'] as const) {
      const body = fixture(`BAD-${field}`, groups.slice(0, 1));
      const c = body.reports[0]!.report.candidates[0]!;
      c.facts = [];
      if (field === 'region')
        c.region = { province: '江苏省', subject: 'buyer', evidenceIds: ['e'] };
      if (field === 'contacts')
        c.contacts = [
          { organization: c.buyer, role: 'buyer', phone: '025-00000000', evidenceIds: ['e'] },
        ];
      if (field === 'suppliers')
        c.suppliers = [
          {
            name: '虚构中标商',
            role: 'winner',
            scope: '第1包',
            awardAmount: '人民币85万元',
            evidenceIds: ['e'],
          },
        ];
      if (field === 'keySpecs') c.keySpecs = { text: '便携式', evidenceIds: ['e'] };
      c.evidence = [];
      expect((await call('uploads', body)).status).toBe(422);
    }
    expect(await service().repo.runs()).toEqual(before);
  });
  it('names the offending candidate and rejects a search result labelled as original without writing a run', async () => {
    const before = await service().repo.runs();
    const body = fixture();
    const c = body.reports[0]!.report.candidates[0]!;
    const trace = body.traces.find((t) => t.id === c.evidence[0]!.traceId)!;
    trace.tool = 'search_public';
    trace.input = { query: '虚构验收搜索' };
    const response = await call('uploads', body);
    expect(response.status).toBe(422);
    const text = await response.text();
    expect(text).toContain(`${body.groups[0]}第1条“${c.title}”`);
    expect(text).toContain('证据类型不一致');
    expect(await service().repo.runs()).toEqual(before);
  });
  it('looks up the committed receipt by research ID and enforces admin access', async () => {
    const body = fixture('RECEIPT-LOOKUP');
    body.reports[0]!.report.gaps.push('参数待核');
    const first = await service().upload(body, source());
    expect(first).toMatchObject({ requestId: body.requestId, status: 'partial', duplicate: false });
    expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
    const response = await call(`uploads/${body.requestId}`);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: unknown }).data).toEqual(first);
    expect(await service().upload(body, source())).toEqual({ ...first, duplicate: true });
    expect((await call(`uploads/${body.requestId}`, undefined, viewer)).status).toBe(403);
    expect((await call(`uploads/${crypto.randomUUID()}`)).status).toBe(404);
  });
  it('keeps stable evidence references across real upload merges and original upgrades', async () => {
    const body = fixture('EVIDENCE-MERGE', groups.slice(0, 1));
    const c = body.reports[0]!.report.candidates[0]!;
    c.evidence[0]!.kind = 'index';
    const trace = body.traces.find((t) => t.id === c.evidence[0]!.traceId)!;
    trace.tool = 'search_public';
    c.evidence[0]!.tablesRead = false;
    Object.assign(trace, captured(c.evidence[0]!.url, 'index'));
    await service().upload(body, source());
    body.requestId = crypto.randomUUID();
    c.evidence[0]!.kind = 'original';
    trace.tool = 'read_public';
    Object.assign(trace, captured(c.evidence[0]!.url));
    const upgraded = await service().upload(body, source());
    const saved = (await service().repo.list(1, 20, upgraded.id)).items[0]!
      .payload as AcquisitionCandidate;
    expect(saved.evidence[0]!.kind).toBe('original');
    body.requestId = crypto.randomUUID();
    c.evidence[0]!.url += '?utm_source=new';
    c.canonicalUrl = c.evidence[0]!.url;
    Object.assign(trace, captured(c.evidence[0]!.url));
    const final = await service().upload(body, source());
    const payload = (await service().repo.list(1, 20, final.id)).items[0]!
      .payload as AcquisitionCandidate;
    expect(payload.evidence.length).toBe(2);
    expect(payload.evidence.some((e) => e.id === payload.facts[0]!.evidenceIds[0])).toBe(true);
  });
  it('has no old cloud execution or schedule write routes', async () => {
    expect((await call('runs', { requestId: crypto.randomUUID(), groupCount: 3 })).status).toBe(
      404,
    );
    expect((await call('schedule', { enabled: true }, admin, 'PUT')).status).toBe(404);
  });
  it('issues a long-lived MCP session and rejects privilege escape and revoked access', async () => {
    expect((await call('mcp-credentials', { confirm: true }, viewer)).status).toBe(403);
    expect(
      (await call('mcp-credentials', { confirm: true }, admin, 'POST', 'https://foreign.example'))
        .status,
    ).toBe(403);
    const authorize = await call('mcp-credentials', { confirm: true });
    expect(authorize.status).toBe(200);
    const { data: credential } = (await authorize.json()) as {
      data: { token: string; accountId: number };
    };
    expect(credential.token).toMatch(/^rd_acqmcp_/);
    expect(credential).not.toHaveProperty('expiresAt');
    const bearer = (path: string, body?: unknown, cookie = false) =>
      app.request(
        `https://localhost/api/v1/${path}`,
        {
          method: body ? 'POST' : 'GET',
          headers: {
            ...(cookie
              ? { Cookie: `${SESSION_COOKIE_NAME}=${credential.token}` }
              : { Authorization: `Bearer ${credential.token}` }),
            Origin: env.APP_ORIGIN,
            'Content-Type': 'application/json',
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
        env,
      );
    expect((await bearer('acquisition/research-pack')).status).toBe(200);
    const inventoryFocus = 'acquisition/inventory-focus';
    expect((await bearer(inventoryFocus)).status).toBe(200);
    expect((await bearer(inventoryFocus, {})).status).toBe(403);
    expect((await call('inventory-focus', undefined, viewer)).status).toBe(403);
    const body = fixture('SCOPED-MCP');
    expect((await bearer('acquisition/uploads', body)).status).toBe(200);
    expect((await bearer(`acquisition/uploads/${body.requestId}`)).status).toBe(200);
    for (const path of [
      'auth/me',
      'system/accounts',
      'acquisition/candidates',
      'inventory/backlog',
      'inventory/backlog/targets',
    ]) {
      expect((await bearer(path)).status).toBe(403);
      expect((await bearer(path, undefined, true)).status).toBe(403);
    }
    expect((await bearer('acquisition/mcp-credentials', { confirm: true })).status).toBe(403);
    const hash = await sha256Hex(credential.token);
    expect(
      await new SessionRepository(env.DB).findActiveAccountByTokenHash(hash, '2099-01-01'),
    ).toMatchObject({ id: credential.accountId });
    const logs = await env.DB.prepare(
      "SELECT after_json FROM audit_log WHERE action='acquisition.mcp.authorize'",
    ).all();
    expect(JSON.stringify(logs)).not.toContain(credential.token);
    await env.DB.prepare('UPDATE session SET revoked_at=? WHERE token_hash=?')
      .bind(new Date().toISOString(), hash)
      .run();
    expect((await bearer('acquisition/research-pack')).status).toBe(401);
    expect((await bearer(inventoryFocus)).status).toBe(401);
    await env.DB.prepare('UPDATE session SET revoked_at=NULL WHERE token_hash=?').bind(hash).run();
    await env.DB.prepare('UPDATE account SET is_admin=0 WHERE id=?')
      .bind(credential.accountId)
      .run();
    expect((await bearer('acquisition/research-pack')).status).toBe(403);
    expect((await bearer(inventoryFocus)).status).toBe(403);
    await env.DB.prepare('UPDATE account SET is_admin=1 WHERE id=?')
      .bind(credential.accountId)
      .run();
    await env.DB.prepare('UPDATE account SET is_active=0 WHERE id=?')
      .bind(credential.accountId)
      .run();
    expect((await bearer('acquisition/research-pack')).status).toBe(401);
    await env.DB.prepare('UPDATE account SET is_active=1 WHERE id=?')
      .bind(credential.accountId)
      .run();
  });
  it('uploads atomically, maps file trace IDs, merges cross-group demands, audits the user and never creates a business opportunity', async () => {
    const body = fixture('UPLOAD-ONE');
    const before = await env.DB.prepare('SELECT COUNT(*) AS n FROM opportunity').first();
    const response = await call('uploads', body);
    expect(response.status).toBe(200);
    const receipt = (
      (await response.json()) as {
        data: { id: number; candidates: number; status: string; duplicate: boolean };
      }
    ).data;
    expect(receipt).toMatchObject({ candidates: 1, status: 'success', duplicate: false });
    const run = await service().repo.run(receipt.id);
    expect(run?.model).toBe('fixture-not-live');
    const list = await service().repo.list(1, 20, receipt.id);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]!.lastChange).toBe('new');
    expect(list.items[0]!.firstSeenAt).toBe(list.items[0]!.lastSeenAt);
    const payload = list.items[0]!.payload as AcquisitionCandidate;
    expect(payload.demands).toHaveLength(3);
    const traces = await service().repo.traces(receipt.id);
    for (const e of payload.evidence)
      expect(traces.some((t) => t.id === e.traceId && t.runId === receipt.id)).toBe(true);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM opportunity').first()).toEqual(before);
    expect(
      (await env.DB.prepare(
        "SELECT account_id AS actor FROM audit_log WHERE action='acquisition.upload' AND entity_id=?",
      )
        .bind(receipt.id)
        .first<{ actor: number }>())!.actor,
    ).toBeGreaterThan(0);
    expect(
      (await env.DB.prepare('SELECT real_validated FROM acquisition_run WHERE id=?')
        .bind(receipt.id)
        .first<{ real_validated: number }>())!.real_validated,
    ).toBe(0);
    expect((await call('candidates', undefined, viewer)).status).toBe(200);
  });
  it('shares actual searches and original review across related groups without product or fixed-host calls', async () => {
    const body = fixture('SHARED-RESEARCH');
    const sharedRead = body.traces.find((t) => t.tool === 'read_public')!;
    body.traces = body.traces.filter(
      (t) =>
        t.id === sharedRead.id ||
        (t.groupName === body.groups[0] && t.direction !== 'product' && t.direction !== 'source'),
    );
    const sharedChecks = body.reports[0]!.report.checks.filter((c) => c.direction !== 'product');
    for (const { group, report } of body.reports) {
      report.checks = sharedChecks.map((c) => ({ ...c, group }));
      report.candidates[0]!.evidence[0]!.traceId = sharedRead.id;
    }
    const receipt = await service().upload(body, source());
    expect(receipt.status).toBe('success');
    expect((await service().runDetail(receipt.id)).gaps).toEqual([]);
    // Stored notices are immutable history; current diagnostics use the same rules as new uploads.
    const historical = `${body.groups[0]}：product缺实际查询\n${body.groups[0]}：固定来源未尝试：www.ccgp.gov.cn`;
    await env.DB.prepare('UPDATE acquisition_run SET error=? WHERE id=?')
      .bind(historical, receipt.id)
      .run();
    const response = await call(`runs/${receipt.id}`, undefined, viewer);
    expect(response.status).toBe(200);
    const detail = ((await response.json()) as { data: AcquisitionRunDetail }).data;
    expect(detail.gaps).toEqual([]);
    expect(detail.run.error).toBe(historical);
    expect((await service().repo.run(receipt.id))!.error).toBe(historical);
  });
  it('preserves snippet candidates as partial and returns grouped actionable gaps', async () => {
    const body = fixture('SNIPPET-ONLY', groups.slice(0, 1));
    const c = body.reports[0]!.report.candidates[0]!;
    c.facts = [];
    c.evidence[0]!.kind = 'index';
    const trace = body.traces.find((t) => t.id === c.evidence[0]!.traceId)!;
    trace.tool = 'search_public';
    c.evidence[0]!.tablesRead = false;
    Object.assign(trace, captured(c.evidence[0]!.url, 'index'));
    const receipt = await service().upload(body, source());
    expect(receipt).toMatchObject({ status: 'partial', candidates: 1 });
    const overview = await service().overview();
    const manifest = (await service().repo.traces(receipt.id)).find(
      (t) => t.tool === 'upload_manifest',
    )!;
    expect(overview.lastUploadedAt).toBe(manifest.createdAt);
    expect(overview.lastUploadedAt).not.toBe(body.startedAt);
    expect((await service().runDetail(receipt.id)).gaps).toEqual([
      { group: body.groups[0], items: ['1项候选尚缺原文读取记录，保留为待核线索'] },
    ]);
  });
  it('keeps business unknowns visible without undoing completed search and review coverage', async () => {
    const body = fixture('BUSINESS-UNKNOWN', groups.slice(0, 1));
    body.reports[0]!.report.gaps = ['预算明细仍待补核'];
    const receipt = await service().upload(body, source());
    expect(receipt.status).toBe('partial');
    expect((await service().runDetail(receipt.id)).gaps).toEqual([
      { group: body.groups[0], items: ['预算明细仍待补核'] },
    ]);
    expect(
      (await service().overview()).groups.find((g) => g.name === body.groups[0])!.lastComplete,
    ).not.toBeNull();
  });
  it('same file is idempotent; changed content with the same request ID is rejected', async () => {
    const body = fixture('UPLOAD-IDEMPOTENT');
    const first = await service().upload(body, source());
    const before = await service().repo.runs();
    expect(await service().upload(body, source())).toEqual({ ...first, duplicate: true });
    expect(await service().repo.runs()).toHaveLength(before.length);
    body.model = 'changed';
    expect((await call('uploads', body)).status).toBe(409);
  });
  it('new rounds preserve candidate ID, append history and include prior facts in the next download', async () => {
    const body = fixture('UPLOAD-CONTINUE');
    const first = await service().upload(body, source());
    const old = (await service().repo.list(1, 20, first.id)).items[0]!;
    body.requestId = crypto.randomUUID();
    for (const r of body.reports) r.report.candidates[0]!.facts = [];
    const second = await service().upload(body, source());
    const next = (await service().repo.list(1, 20, second.id)).items[0]!;
    expect(next.id).toBe(old.id);
    expect((next.payload as AcquisitionCandidate).facts[0]!.value).toBe('1台');
    expect((await service().repo.history(Number(old.id))).length).toBeGreaterThan(3);
    expect((await service().researchPack()).previous.some((c) => c.id === old.id)).toBe(true);
  });
  it('rejects duplicate/unknown trace references and invalid groups without any partial writes', async () => {
    const before = await service().repo.runs();
    const bad = fixture();
    bad.reports[2]!.report.candidates[0]!.evidence[0]!.traceId = 999999;
    expect((await call('uploads', bad)).status).toBe(422);
    bad.traces.push(bad.traces[0]!);
    expect((await call('uploads', bad)).status).toBe(422);
    bad.groups = ['不在目录中', ...groupNames.slice(1)];
    expect((await call('uploads', bad)).status).toBe(422);
    expect(await service().repo.runs()).toEqual(before);
  });
  it('accepts original body facts without tables and preserves missing review as a research gap', async () => {
    const body = fixture();
    body.reports[2]!.report.candidates[0]!.evidence[0]!.tablesRead = false;
    expect((await call('uploads', body)).status).toBe(200);
    const bad = fixture();
    for (const report of bad.reports) report.report.reviewed = false;
    bad.reports[2]!.report.candidates[0]!.evidence[0]!.tablesRead = false;
    for (const trace of bad.traces) trace.phase = 'discover';
    const response = await call('uploads', bad);
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as { data: { status: string; gaps: unknown[] } };
    expect(data.status).toBe('partial');
    expect(data.gaps.length).toBeGreaterThan(0);
  });
  it('stores an HTTP search page as a pending candidate and rejects executable links', async () => {
    const body = fixture(crypto.randomUUID(), [groupNames[0]!]);
    const c = body.reports[0]!.report.candidates[0]!;
    const url = 'http://legacy.edu.cn/search?q=instrument';
    c.canonicalUrl = url;
    c.facts = [];
    c.evidence[0]!.url = url;
    c.evidence[0]!.kind = 'index';
    c.evidence[0]!.tablesRead = false;
    c.judgment = '出处待查；仅找到真实搜索页';
    c.unknowns = ['具体公告原文尚未定位'];
    body.reports[0]!.report.reviewed = false;
    const trace = body.traces.find((t) => t.id === c.evidence[0]!.traceId)!;
    Object.assign(trace, captured(url, 'entry', ''));
    const response = await call('uploads', body);
    expect(response.status).toBe(200);
    const receipt = (await response.json()) as { data: { status: string } };
    expect(receipt.data.status).toBe('partial');
    const bad = structuredClone(body);
    bad.requestId = crypto.randomUUID();
    bad.reports[0]!.report.candidates[0]!.canonicalUrl = 'javascript:alert(1)';
    expect((await call('uploads', bad)).status).toBe(422);
  });
  it('records incomplete research as partial, leaves existing candidates intact and preserves source failure', async () => {
    const body = fixture();
    body.reports.forEach((r) => {
      r.report.candidates = [];
      r.report.checks = [];
      r.report.reviewed = false;
    });
    body.traces.at(-1)!.status = 'failed';
    const receipt = await service().upload(body, source());
    expect(receipt.status).toBe('partial');
    expect((await service().repo.run(receipt.id))!.error).toContain('缺实际查询');
    const sourceRow = (await service().overview()).sources.find(
      (s) => s.url === 'https://public.edu.cn/notice/1',
    )!;
    expect(sourceRow.lastSuccess).not.toBeNull();
    expect(sourceRow.lastFailure).not.toBeNull();
  });
  it('rejects invalid JSON shapes, oversized uploads, wrong method and impossible times', async () => {
    expect((await call('uploads', { text: '一篇报告' })).status).toBe(422);
    const huge = fixture();
    huge.traces[0]!.output = { text: 'a'.repeat(4 * 1024 * 1024) };
    expect((await call('uploads', huge)).status).toBe(422);
    huge.traces[0]!.output = { text: 'a'.repeat(65 * 1024) };
    expect((await call('uploads', huge)).status).toBe(422);
    const wrong = fixture();
    wrong.methodVersion = 'v1';
    expect((await call('uploads', wrong)).status).toBe(422);
    wrong.methodVersion = 'v2.4';
    wrong.finishedAt = '2026-11-03T00:00:00.000Z';
    expect((await call('uploads', wrong)).status).toBe(422);
  });
  it('concurrent identical uploads create one run; stale candidate versions roll back the entire upload', async () => {
    const body = fixture('UPLOAD-RACE');
    const receipts = await Promise.all([
      service().upload(body, source()),
      service().upload(body, source()),
    ]);
    expect(receipts[0]!.id).toBe(receipts[1]!.id);
    const next = fixture('UPLOAD-RACE'),
      s = service();
    const original = s.repo.leadCandidates.bind(s.repo);
    vi.spyOn(s.repo, 'leadCandidates').mockImplementation(async (candidate) => {
      const rows = await original(candidate);
      const row = rows[0]?.[0];
      if (row)
        await env.DB.prepare(
          'UPDATE acquisition_candidate SET row_version=row_version+1 WHERE id=?',
        )
          .bind(row.id)
          .run();
      return rows;
    });
    const runs = await s.repo.runs();
    await expect(s.upload(next, source())).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect(await s.repo.runs()).toEqual(runs);
  });
  it('completes a clean ELT batch, including an empty group, without touching last_complete', async () => {
    const before = await completeLedger();
    const body = eltUpload();
    const receipt = await service().upload(body, source());
    expect(receipt).toMatchObject({ status: 'success', candidates: 1 });
    const run = (await service().repo.run(receipt.id))!;
    expect(run.researchMode).toBe('elt');
    expect(run.candidateCount).toBe(1);
    expect((await service().runDetail(receipt.id)).gaps).toEqual([]);
    const manifest = (await service().repo.traces(receipt.id)).find(
      (trace) => trace.tool === 'upload_manifest',
    )!;
    expect(manifest.output).toMatchObject({ researchMode: 'elt', candidateCount: 1 });
    expect(await completeLedger()).toEqual(before);
  });
  it('marks an ELT batch partial for report gaps or a missing original, still without search gaps', async () => {
    const before = await completeLedger();
    const gapped = eltUpload('缺有效详页链接，未导出：示例');
    const gapReceipt = await service().upload(gapped, source());
    expect(gapReceipt.status).toBe('partial');
    expect((await service().runDetail(gapReceipt.id)).gaps).toEqual([
      { group: '冠层结构与光', items: ['缺有效详页链接，未导出：示例'] },
    ]);
    const unread = eltUpload('', false);
    const unreadReceipt = await service().upload(unread, source());
    expect(unreadReceipt.status).toBe('partial');
    expect((await service().runDetail(unreadReceipt.id)).gaps).toEqual([
      { group: '叶片气孔', items: ['1项候选尚缺原文读取记录，保留为待核线索'] },
    ]);
    expect(await completeLedger()).toEqual(before);
  });
  it('keeps a payload without researchMode on the hand-search path and still records last_complete', async () => {
    const name = groups.at(-1)!;
    const body = fixture(crypto.randomUUID(), [name]);
    body.finishedAt = '2026-12-01T00:00:00.000Z';
    expect(body.researchMode).toBeUndefined();
    const receipt = await service().upload(body, source());
    expect(receipt.status).toBe('success');
    const run = (await service().repo.run(receipt.id))!;
    expect(run.researchMode).toBe('hand_search');
    expect(run.candidateCount).toBe(1);
    expect(await service().upload(body, source())).toMatchObject({ id: receipt.id, duplicate: true });
    expect((await service().overview()).groups.find((group) => group.name === name)!.lastComplete).toBe(
      body.finishedAt,
    );
    const explicit = fixture(crypto.randomUUID(), [groups.at(-2)!]);
    explicit.researchMode = 'hand_search';
    explicit.finishedAt = '2026-12-01T00:00:00.000Z';
    const marked = await service().upload(explicit, source());
    expect(marked.status).toBe('success');
    expect((await service().repo.run(marked.id))!.researchMode).toBe('hand_search');
    expect(
      (await service().overview()).groups.find((group) => group.name === groups.at(-2)!)!.lastComplete,
    ).toBe(explicit.finishedAt);
  });
});
