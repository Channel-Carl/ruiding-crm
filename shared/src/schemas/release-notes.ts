import { z } from 'zod';
export const releaseIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9._-]+$/);
export const releasePageQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export const releaseReadRequestSchema = z
  .object({
    releaseIds: z
      .array(releaseIdSchema)
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length),
  })
  .strict();
export interface ReleasePublic {
  releaseId: string;
  releasedAt: string;
  title: string;
  read: boolean;
  items: Array<{
    id: string;
    category: 'feature' | 'fix' | 'optimize';
    title: string;
    content: string;
  }>;
}
