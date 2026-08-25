import { z } from 'zod';
import { RESEARCH_PROJECT_STATUSES, RESEARCH_PROJECT_TYPES } from '../enums/sales';
import { businessDateSchema, nonNegativeCentsSchema, rowVersionSchema } from './common';

export const researchProjectTypeSchema = z.enum(RESEARCH_PROJECT_TYPES);
export const researchProjectStatusSchema = z.enum(RESEARCH_PROJECT_STATUSES);

export const researchProjectPublicSchema = z.object({
  id: z.number().int().positive(),
  organizationUnitId: z.number().int().positive(),
  leaderContactId: z.number().int().positive().nullable(),
  name: z.string(),
  projectType: researchProjectTypeSchema,
  fundingSource: z.string().nullable(),
  projectCode: z.string().nullable(),
  status: researchProjectStatusSchema,
  budgetCents: nonNegativeCentsSchema.nullable(),
  startDate: businessDateSchema.nullable(),
  endDate: businessDateSchema.nullable(),
  ownerAccountId: z.number().int().positive(),
  description: z.string().nullable(),
  rowVersion: rowVersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
});
export type ResearchProjectPublic = z.infer<typeof researchProjectPublicSchema>;

export const createResearchProjectRequestSchema = z.object({
  organizationUnitId: z.number().int().positive(),
  leaderContactId: z.number().int().positive().nullable().optional(),
  name: z.string().min(1).max(200),
  projectType: researchProjectTypeSchema,
  fundingSource: z.string().max(200).nullable().optional(),
  projectCode: z.string().max(100).nullable().optional(),
  status: researchProjectStatusSchema.optional(),
  budgetCents: nonNegativeCentsSchema.nullable().optional(),
  startDate: businessDateSchema.nullable().optional(),
  endDate: businessDateSchema.nullable().optional(),
  ownerAccountId: z.number().int().positive().optional(),
  description: z.string().max(5000).nullable().optional(),
});

export const patchResearchProjectRequestSchema = createResearchProjectRequestSchema
  .partial()
  .extend({
    rowVersion: rowVersionSchema,
    reason: z.string().min(1).max(500).optional(),
  });

export const putProjectTopicsRequestSchema = z.object({
  topicIds: z.array(z.number().int().positive()),
  rowVersion: rowVersionSchema,
});

export const archiveResearchProjectRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const researchProjectDetailSchema = researchProjectPublicSchema.extend({
  topicIds: z.array(z.number().int().positive()),
  organizationName: z.string(),
  leaderContactName: z.string().nullable(),
  needCount: z.number().int().nonnegative(),
  activeNeedCount: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
});
export type ResearchProjectDetail = z.infer<typeof researchProjectDetailSchema>;

export const researchProjectListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  q: z.string().max(100).optional(),
  organizationUnitId: z.coerce.number().int().positive().optional(),
  ownerAccountId: z.coerce.number().int().positive().optional(),
  status: researchProjectStatusSchema.optional(),
  topicId: z.coerce.number().int().positive().optional(),
  archived: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type ResearchProjectListQuery = z.infer<typeof researchProjectListQuerySchema>;
