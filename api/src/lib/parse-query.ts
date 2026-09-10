import type { ZodType } from 'zod';
import { formatZodIssues } from '@ruiding/shared';
import { AppError } from './errors';

export function parseQuery<T>(schema: ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const { message, fields } = formatZodIssues(parsed.error.issues);
    throw new AppError(
      'VALIDATION_ERROR',
      message || '筛选条件无效，请刷新页面后再试',
      fields,
    );
  }
  return parsed.data;
}
