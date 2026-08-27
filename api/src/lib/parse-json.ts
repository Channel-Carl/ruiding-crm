import type { ZodType } from 'zod';
import { AppError } from './errors';

const MAX_JSON_BODY_BYTES = 256 * 1024;

export async function parseJson<T>(request: Request, schema: ZodType<T>): Promise<T> {
  const contentType = request.headers.get('Content-Type') ?? '';
  if (request.method !== 'GET' && request.method !== 'HEAD' && !contentType.includes('application/json')) {
    throw new AppError('VALIDATION_ERROR', '请求必须使用 application/json');
  }
  const declaredLength = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BODY_BYTES) {
    throw new AppError('VALIDATION_ERROR', '请求体过大');
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    throw new AppError('VALIDATION_ERROR', '请求体不是有效 JSON');
  }
  if (new TextEncoder().encode(text).length > MAX_JSON_BODY_BYTES) {
    throw new AppError('VALIDATION_ERROR', '请求体过大');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    throw new AppError('VALIDATION_ERROR', '请求体不是有效 JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.') || '_root';
      fields[key] = issue.message;
    }
    throw new AppError('VALIDATION_ERROR', '字段校验失败', fields);
  }
  return parsed.data;
}
