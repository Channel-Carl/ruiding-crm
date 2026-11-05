import {
  acquisitionPublicUrlSchema,
  type AcquisitionTrace,
  type AcquisitionUpload,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { groups, manifest } from './resources';
import { evidenceFields, identity, validateEvidence } from './rules';

// Shared by the upload service and the local validator. No database or network access.
export async function validateAcquisitionUpload(body: AcquisitionUpload) {
  const invalid = (message: string): never => {
    throw new AppError('VALIDATION_ERROR', message);
  };
  if (body.methodVersion !== manifest.version)
    invalid(`研究方法版本须为${manifest.version}，请重新下载研究资料`);
  if (body.model === '填写本机实际使用的模型') invalid('请填写本机实际使用的模型');
  if (
    Date.parse(body.finishedAt) < Date.parse(body.startedAt) ||
    Date.parse(body.finishedAt) > Date.now() + 300_000
  )
    invalid('研究结束时间不能早于开始时间或晚于当前时间');
  if (
    new Set(body.groups).size !== body.groups.length ||
    body.groups.some((g) => !groups.includes(g))
  )
    invalid('用途组必须来自33组目录，且不能重复');
  if (
    new Set(body.reports.map((r) => r.group)).size !== body.groups.length ||
    body.reports.length !== body.groups.length ||
    body.reports.some((r) => !body.groups.includes(r.group))
  )
    invalid('每个本批用途组须有且只有一份报告，未完成的组请说明缺口');
  const ids = new Set(body.traces.map((t) => t.id));
  if (ids.size !== body.traces.length) invalid('工具记录编号不能重复');
  const requireTrace = (id: number) => {
    if (!ids.has(id)) invalid(`工具记录${id}不存在，不能引用旧轮次的轨迹号`);
  };
  for (const t of body.traces) {
    if (!body.groups.includes(t.groupName)) invalid('工具记录包含本批范围外的用途组');
    if (
      Date.parse(t.createdAt) < Date.parse(body.startedAt) ||
      Date.parse(t.createdAt) > Date.parse(body.finishedAt)
    )
      invalid('工具记录时间须在本轮研究起止时间内');
    if (t.tool === 'search_public' && (typeof t.input.query !== 'string' || !t.input.query.trim()))
      invalid('搜索记录缺少实际查询词');
    if (t.tool !== 'search_public' && !acquisitionPublicUrlSchema.safeParse(t.input.url).success)
      invalid('读取记录缺少有效的 HTTP 或 HTTPS 原文链接');
  }
  const traces: AcquisitionTrace[] = body.traces.map((t) => ({ ...t, runId: 0 }));
  for (const { group, report } of body.reports) {
    for (const check of report.checks) {
      if (check.group !== group) invalid('报告的覆盖检查不能引用其他用途组');
      [...check.traceIds, ...check.adjustmentTraceIds].forEach(requireTrace);
    }
    const seen = new Set<string>();
    for (const [index, c] of report.candidates.entries()) {
      const context = `${group}第${index + 1}条“${c.title}”：`;
      if (new Set(c.evidence.map((e) => e.id)).size !== c.evidence.length)
        invalid(`${context}候选内的证据编号不能重复`);
      if (c.demands.some((d) => !groups.includes(d.group)))
        invalid(`${context}候选用途不在33组目录`);
      c.evidence.forEach((e) => requireTrace(e.traceId));
      try {
        validateEvidence(c, traces);
      } catch (error) {
        if (error instanceof Error) invalid(`${context}${error.message}`);
        throw error;
      }
      const { key } = await identity(c);
      if (seen.has(key)) invalid(`${group}中同一项目、包和轮次重复，请合并需求项`);
      seen.add(key);
    }
  }
}
