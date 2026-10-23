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
  topicCount: z.number().int().nonnegative().optional(),
  contactCount: z.number().int().nonnegative().optional(),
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
  type: organizationTypeSchema.optional(),
  name: z.string().max(200).optional(),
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

export const patchOrganizationRequestSchema = createOrganizationRequestSchema.partial().extend({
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

// ---------------------------------------------------------------------------
// slice-06 6D: customer map 360 overview (one call, five blocks)
// ---------------------------------------------------------------------------

export const overviewContactSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  title: z.string().nullable(),
});

export const overviewOpportunitySchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  trackingStatus: z.string().nullable(),
  amountCents: z.number().int().nonnegative(),
});

export const overviewContractSchema = z.object({
  id: z.number().int().positive(),
  contractNo: z.string(),
  title: z.string().nullable(),
  outstandingCents: z.number().int().nonnegative(),
});

export const overviewAssetSchema = z.object({
  id: z.number().int().positive(),
  brand: z.string(),
  model: z.string(),
  serialNo: z.string().nullable(),
  warrantyUntil: z.string().nullable(),
});

export const overviewServiceCaseSchema = z.object({
  id: z.number().int().positive(),
  caseNo: z.string(),
  subject: z.string(),
  scheduledAt: z.string().nullable(),
});

export const overviewRfmSchema = z.object({
  forbidden: z.boolean().optional(),
  hasContract: z.boolean(),
  lastSignDate: z.string().nullable(),
  recencyDays: z.number().int().nullable(),
  recent1YearCount: z.number().int(),
  recent1YearAmountCents: z.number().int().nullable(),
  totalCount: z.number().int(),
  totalAmountCents: z.number().int().nullable(),
  segment: z.string().nullable(),
  segmentLabel: z.string().nullable(),
  strategyAdvice: z.string().nullable(),
  expiringAssetsCount: z.number().int().optional(),
  outstandingCents: z.number().int().nullable().optional(),
});

function overviewBlock<T extends { id: number }>(itemSchema: z.ZodType<T>) {
  return z.object({
    items: z.array(itemSchema),
    total: z.number().int().nonnegative(),
    forbidden: z.boolean().optional(),
    paymentStatusVisible: z.boolean().optional(),
  });
}

export const organizationOverviewSchema = z.object({
  contacts: overviewBlock(overviewContactSchema),
  opportunities: overviewBlock(overviewOpportunitySchema),
  contracts: overviewBlock(overviewContractSchema),
  assets: overviewBlock(overviewAssetSchema),
  serviceCases: overviewBlock(overviewServiceCaseSchema),
  rfm: overviewRfmSchema.optional(),
});

export type OrganizationOverviewContact = z.infer<typeof overviewContactSchema>;
export type OrganizationOverviewOpportunity = z.infer<typeof overviewOpportunitySchema>;
export type OrganizationOverviewContract = z.infer<typeof overviewContractSchema>;
export type OrganizationOverviewAsset = z.infer<typeof overviewAssetSchema>;
export type OrganizationOverviewServiceCase = z.infer<typeof overviewServiceCaseSchema>;
export type OrganizationOverviewRfm = z.infer<typeof overviewRfmSchema>;
export type OrganizationOverview = z.infer<typeof organizationOverviewSchema>;
