import type { ZodType } from 'zod';
import { formatZodIssues } from '@ruiding/shared';
import { AppError } from './errors';

const MAX_JSON_BODY_BYTES = 256 * 1024;

export async function parseJson<T>(
  request: Request,
  schema: ZodType<T>,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<T> {
  const contentType = request.headers.get('Content-Type') ?? '';
  if (
    request.method !== 'GET' &&
    request.method !== 'HEAD' &&
    !contentType.includes('application/json')
  ) {
    throw new AppError('VALIDATION_ERROR', '保存失败，请刷新页面后再试');
  }
  const declaredLength = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new AppError('VALIDATION_ERROR', '内容太大，请删减后再保存');
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    throw new AppError('VALIDATION_ERROR', '保存失败，请刷新页面后再试');
  }
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new AppError('VALIDATION_ERROR', '内容太大，请删减后再保存');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    throw new AppError('VALIDATION_ERROR', '保存失败，请刷新页面后再试');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const { message, fields } = formatZodIssues(parsed.error.issues);
    throw new AppError('VALIDATION_ERROR', message, fields);
  }
  return parsed.data;
}
