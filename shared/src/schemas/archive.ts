import { z } from 'zod';

const archivePageSchema = z.coerce.number().int().positive().max(100000);
const archivePageSizeSchema = z.coerce.number().int().min(1).max(100);

export const archiveEntityTypeSchema = z.enum([
  'organization_unit',
  'contact',
  'opportunity',
  'contract',
  'asset',
  'service_case',
  'activity',
  'task',
  'supplier',
  'purchase_order',
]);
export type ArchiveEntityType = z.infer<typeof archiveEntityTypeSchema>;

export const archiveCenterListQuerySchema = z.object({
  type: archiveEntityTypeSchema.optional(),
  q: z.string().trim().max(100).optional(),
  page: archivePageSchema.optional(),
  pageSize: archivePageSizeSchema.optional(),
});
export type ArchiveCenterListQuery = z.infer<typeof archiveCenterListQuerySchema>;

export const archivedRecordSchema = z.object({
  entityType: archiveEntityTypeSchema,
  entityId: z.number().int().positive(),
  title: z.string(),
  subtitle: z.string().nullable(),
  archivedAt: z.string(),
  archivedByAccountId: z.number().int().positive().nullable(),
  archivedByName: z.string().nullable(),
});
export type ArchivedRecord = z.infer<typeof archivedRecordSchema>;

export const archiveCenterListResponseSchema = z.object({
  items: z.array(archivedRecordSchema),
  page: z.object({
    page: archivePageSchema,
    pageSize: archivePageSizeSchema,
    total: z.number().int().nonnegative(),
  }),
});
export type ArchiveCenterListResponse = z.infer<typeof archiveCenterListResponseSchema>;
