import { readFileSync } from 'node:fs';
import {
  acquisitionResearchMode,
  acquisitionUploadSchema,
  ACQUISITION_UPLOAD_MAX_BYTES,
} from '../shared/src/index';
import { validateAcquisitionUpload } from '../api/src/modules/acquisition/validation';
import { assessReport, identity } from '../api/src/modules/acquisition/rules';
import { sha256Hex } from '../api/src/lib/crypto';

try {
  const inputs = process.argv.slice(2);
  const previousFiles = [];
  while (inputs[0] === '--previous' && inputs[1]) {
    previousFiles.push(inputs[1]);
    inputs.splice(0, 2);
  }
  if (!inputs.length || (inputs.includes('--stdin') && inputs.length !== 1))
    throw new Error(
      '用法：pnpm exec tsx scripts/validate-acquisition-upload.ts [--previous 旧成果路径] 文件路径... 或 --stdin',
    );
  const previousRounds = new Map<string, Set<string>>();
  const normalize = (value: string | null) => value?.normalize('NFKC').trim().toLowerCase();
  for (const file of previousFiles) {
    const previous = acquisitionUploadSchema.parse(
      JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')),
    );
    for (const { report } of previous.reports) {
      for (const c of report.candidates) {
        const key = (await identity({ ...c, roundKey: 'comparison' })).key;
        const rounds = previousRounds.get(key) ?? new Set();
        rounds.add(normalize(c.roundKey)!);
        previousRounds.set(key, rounds);
      }
    }
  }
  for (const input of inputs) {
    const raw = readFileSync(input === '--stdin' ? 0 : input, 'utf8');
    if (Buffer.byteLength(raw) > ACQUISITION_UPLOAD_MAX_BYTES)
      throw new Error('结果文件不能超过4MiB');
    const parsed = acquisitionUploadSchema.safeParse(JSON.parse(raw.replace(/^\uFEFF/, '')));
    if (!parsed.success)
      throw new Error(
        parsed.error.issues.map((issue) => `${issue.path.join('.')}：${issue.message}`).join('\n'),
      );
    const body = parsed.data;
    await validateAcquisitionUpload(body);
    const conflicts = [];
    for (const { group, report } of body.reports) {
      for (const c of report.candidates) {
        if (c.previousCandidateId !== null && c.relationEvidenceId) continue;
        if (!previousRounds.size) continue;
        const key = (await identity({ ...c, roundKey: 'comparison' })).key;
        const rounds = previousRounds.get(key);
        if (rounds && !rounds.has(normalize(c.roundKey)!))
          conflicts.push(
            `【${group}】${c.title}：旧轮次 ${[...rounds].join('、')}，本次 ${c.roundKey}`,
          );
      }
    }
    if (conflicts.length)
      throw new Error(
        ['同一线索的轮次发生变化。请沿用旧轮次，或提供真实新轮次的原文关联。', ...conflicts].join(
          '\n',
        ),
      );
    const traces = body.traces.map((t) => ({ ...t, runId: 0 }));
    const coverage = body.reports.map(({ group, report }) => ({
      group,
      ...assessReport(group, report, traces, acquisitionResearchMode(body.researchMode)),
    }));
    console.log(
      JSON.stringify({
        file: input,
        valid: true,
        requestId: body.requestId,
        sha256: await sha256Hex(JSON.stringify(body)),
        candidates: body.reports.reduce((n, r) => n + r.report.candidates.length, 0),
        groups: body.groups.length,
        traces: traces.length,
        completeGroups: coverage.filter((c) => c.complete).length,
        gaps: coverage.filter((c) => c.gaps.length),
        scope: '本地格式、时间、引用及证据检查通过；未访问数据库、未验证线上前态或上传入库',
      }),
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
