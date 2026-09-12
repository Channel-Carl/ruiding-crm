import { z } from 'zod';
import { isBusinessDate, isUtcDateTime } from '../enums/sales';

export const businessDateSchema = z
  .string()
  .refine(isBusinessDate, '请选择有效日期');
export type BusinessDateInput = z.infer<typeof businessDateSchema>;

export const utcDateTimeSchema = z
  .string()
  .refine(isUtcDateTime, '请选择有效时间');
export type UtcDateTimeInput = z.infer<typeof utcDateTimeSchema>;

/** Non-negative safe-integer amount in fen (RMB cents). */
export const nonNegativeCentsSchema = z
  .number()
  .int()
  .nonnegative()
  .refine(Number.isSafeInteger, '金额太大，系统存不下，请核对后再填');

/** Strictly positive safe-integer amount in fen. */
export const positiveCentsSchema = z
  .number()
  .int()
  .positive()
  .refine(Number.isSafeInteger, '金额太大，系统存不下，请核对后再填');

export const rowVersionSchema = z.number().int().positive();

export const listQueryBaseSchema = z.object({
  page: z.number().int().positive().max(100000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
  q: z.string().max(100).optional(),
  archived: z.boolean().optional(),
});

/** Paged list payload returned by `/api/v1` list endpoints. */
export interface ListResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}
