import type { ZodType } from 'zod';
import { AppError } from './errors';

export async function parseJson<T>(request: Request, schema: ZodType<T>): Promise<T> {
  const contentType = request.headers.get('Content-Type') ?? '';
  if (request.method !== 'GET' && request.method !== 'HEAD' && !contentType.includes('application/json')) {
    throw new AppError('VALIDATION_ERROR', '请求必须使用 application/json');
  }
  let raw: unknown;
  try {
    raw = await request.json();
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
