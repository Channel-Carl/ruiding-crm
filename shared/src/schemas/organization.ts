import { z } from 'zod';
import { ORGANIZATION_IMPORTANCE, ORGANIZATION_TYPES } from '../enums/organization';

export const organizationTypeSchema = z.enum(ORGANIZATION_TYPES);
export const organizationImportanceSchema = z.enum(ORGANIZATION_IMPORTANCE);

export const organizationUnitPublicSchema = z.object({
  id: z.number().int().positive(),
  parentId: z.number().int().positive().nullable(),
  type: organizationTypeSchema,
  name: z.string(),
  shortName: z.string().nullable(),
  province: z.string().nullable(),
  city: z.string().nullable(),
  address: z.string().nullable(),
  website: z.string().nullable(),
  importance: organizationImportanceSchema,
  isInternal: z.boolean(),
  ownerAccountId: z.number().int().positive().nullable(),
  remark: z.string().nullable(),
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  path: z.array(z.string()),
  hasChildren: z.boolean().optional(),
  currentAffiliationCount: z.number().int().nonnegative().optional(),
});

export type OrganizationUnitPublic = z.infer<typeof organizationUnitPublicSchema>;

export const organizationAliasSchema = z.object({
  id: z.number().int().positive(),
  alias: z.string(),
  createdAt: z.string(),
});

export const createOrganizationRequestSchema = z.object({
  parentId: z.number().int().positive().nullable().optional(),
  type: organizationTypeSchema,
  name: z.string().min(1).max(200),
  shortName: z.string().max(100).nullable().optional(),
  province: z.string().max(50).nullable().optional(),
  city: z.string().max(50).nullable().optional(),
  address: z.string().max(300).nullable().optional(),
  website: z.string().max(300).nullable().optional(),
  importance: organizationImportanceSchema.optional(),
  isInternal: z.boolean().optional(),
  ownerAccountId: z.number().int().positive().nullable().optional(),
  remark: z.string().max(2000).nullable().optional(),
  confirmSimilar: z.boolean().optional(),
});

export const patchOrganizationRequestSchema = createOrganizationRequestSchema
  .partial()
  .extend({
    rowVersion: z.number().int().positive(),
  });

export const moveOrganizationRequestSchema = z.object({
  parentId: z.number().int().positive().nullable(),
  rowVersion: z.number().int().positive(),
});

export const archiveOrganizationRequestSchema = z.object({
  rowVersion: z.number().int().positive(),
  confirmAffiliations: z.boolean().optional(),
});

export const createAliasRequestSchema = z.object({
  alias: z.string().min(1).max(200),
});

export const putOrganizationTopicsRequestSchema = z.object({
  rowVersion: z.number().int().positive(),
  topicIds: z.array(z.number().int().positive()),
});

export const mergeOrganizationRequestSchema = z.object({
  targetId: z.number().int().positive(),
  rowVersion: z.number().int().positive(),
  targetRowVersion: z.number().int().positive(),
  previewHash: z.string().min(16).max(128),
  reason: z.string().min(1).max(500),
});
