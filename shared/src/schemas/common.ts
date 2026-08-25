import { z } from 'zod';
import { isBusinessDate, isUtcDateTime } from '../enums/sales';

export const businessDateSchema = z
  .string()
  .refine(isBusinessDate, '日期格式必须为 YYYY-MM-DD');
export type BusinessDateInput = z.infer<typeof businessDateSchema>;

export const utcDateTimeSchema = z
  .string()
  .refine(isUtcDateTime, '时间必须为 RFC3339 UTC 格式');
export type UtcDateTimeInput = z.infer<typeof utcDateTimeSchema>;

/** Non-negative safe-integer amount in fen (RMB cents). */
export const nonNegativeCentsSchema = z
  .number()
  .int()
  .nonnegative()
  .refine(Number.isSafeInteger, '金额超出安全整数范围');

/** Strictly positive safe-integer amount in fen. */
export const positiveCentsSchema = z
  .number()
  .int()
  .positive()
  .refine(Number.isSafeInteger, '金额超出安全整数范围');

export const rowVersionSchema = z.number().int().positive();

export const listQueryBaseSchema = z.object({
  page: z.number().int().positive().max(100000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
  q: z.string().max(100).optional(),
  archived: z.boolean().optional(),
});
