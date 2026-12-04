import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, relative, isAbsolute, extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { loadCredential, origin } from './vault.mjs';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const researchRoot = 'D:/RD业务/客户拓展研究';
const maxBytes = 4 * 1024 * 1024;

export function loadResult(path, root = researchRoot) {
  const actual = realpathSync(path),
    base = realpathSync(root),
    rel = relative(base, actual);
  if (
    isAbsolute(rel) ||
    rel === '..' ||
    rel.startsWith('..\\') ||
    rel.startsWith('../') ||
    extname(actual).toLowerCase() !== '.json'
  )
    throw new Error('只允许读取客户拓展研究目录中的JSON成果文件');
  if (statSync(actual).size > maxBytes) throw new Error('上传成果超过4MiB');
  const text = readFileSync(actual, 'utf8').replace(/^\uFEFF/, '');
  const body = JSON.parse(text);
  return { path: actual, text, body };
}

export function validateResult(result) {
  const checked = spawnSync(
    process.execPath,
    [
      resolve(project, 'node_modules/tsx/dist/cli.mjs'),
      resolve(project, 'scripts/validate-acquisition-upload.ts'),
      '--stdin',
    ],
    {
      input: result.text,
      cwd: project,
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 6 * 1024 * 1024,
      windowsHide: true,
    },
  );
  if (checked.error) throw new Error('本地校验进程无法完成', { cause: checked.error });
  if (checked.status !== 0) throw new Error(checked.stderr.trim() || '本地校验未通过');
  const evidenceTraceIds = new Set(
    result.body.reports.flatMap(({ report }) =>
      report.candidates.flatMap((candidate) => candidate.evidence.map(({ traceId }) => traceId)),
    ),
  );
  for (const trace of result.body.traces) {
    if (!evidenceTraceIds.has(trace.id)) continue;
    const recordId = trace.input.sourceRecordId;
    const sourceDir = resolve(dirname(result.path), 'sources');
    const path = resolve(sourceDir, `${recordId}.json`);
    let record, stat;
    try {
      stat = statSync(path);
      if (realpathSync(path) !== path || stat.size > 16 * 1024)
        throw new Error('出处文件路径或大小无效');
      record = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new Error(`缺少可核对的本机出处记录 ${recordId}，请在成果同目录重新取证`, {
        cause: error,
      });
    }
    const createdAtMs = Date.parse(record.createdAt);
    if (
      record.source?.kind === 'index' ||
      !Number.isFinite(createdAtMs) ||
      Math.abs(stat.mtimeMs - createdAtMs) > 10_000 ||
      trace.createdAt !== record.createdAt ||
      !isDeepStrictEqual(trace.output.source, record.source)
    )
      throw new Error(`工具记录 ${trace.id} 与本机保存的出处不一致，请重新汇总`);
  }
  return JSON.parse(checked.stdout);
}

export class CrmError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function crmRequest(
  path,
  { method = 'GET', body, credential = loadCredential(), fetcher = fetch } = {},
) {
  const response = await fetcher(origin + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(45000),
    headers: {
      Authorization: `Bearer ${credential.token}`,
      Origin: origin,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body ? { body } : {}),
  });
  let envelope;
  try {
    envelope = await response.json();
  } catch {
    throw new CrmError(
      'CRM未返回有效回执，可能被访问限制拦截',
      response.status >= 400 ? response.status : 502,
    );
  }
  if (!response.ok || envelope.error)
    throw new CrmError(envelope.error?.message ?? 'CRM请求失败', response.status);
  return envelope;
}

export async function uploadResult(result, validation, request = crmRequest) {
  let envelope;
  try {
    envelope = await request('/api/v1/acquisition/uploads', { method: 'POST', body: result.text });
  } catch (error) {
    if (error instanceof CrmError && error.status < 500) throw error;
    try {
      envelope = await request(`/api/v1/acquisition/uploads/${validation.requestId}`);
    } catch {
      return {
        uploadStatus: 'unknown',
        researchRequestId: validation.requestId,
        message: '暂时无法确认是否已保存；保留原文件和编号，查回或原样重试，不换编号',
        localGaps: validation.gaps,
      };
    }
  }
  const receipt = envelope.data;
  if (
    receipt?.requestId !== validation.requestId ||
    receipt.sha256 !== validation.sha256 ||
    !['success', 'partial'].includes(receipt.status) ||
    !Number.isInteger(receipt.id) ||
    !Array.isArray(receipt.gaps)
  )
    throw new Error('CRM回执与本地研究编号/内容不一致，不能认定此文件保存成功');
  const saved = {
    uploadStatus: receipt.duplicate ? 'already_saved' : 'saved',
    environment: 'preview',
    ...receipt,
    requestTraceId: envelope.requestId,
    message:
      receipt.status === 'partial'
        ? '已保存，研究仍有缺口'
        : '已保存；记录检查通过不等于原网页真实性验收',
  };
  // A receipt file is separate from the immutable research result and can be regenerated by lookup.
  const receiptPath = result.path.replace(/\.json$/i, '.上传回执.json');
  try {
    writeFileSync(receiptPath, JSON.stringify(saved, null, 2) + '\n', 'utf8');
  } catch {
    saved.localReceiptWarning = 'CRM已保存，但本地回执文件写入失败；可按研究编号查回';
  }
  return saved;
}
