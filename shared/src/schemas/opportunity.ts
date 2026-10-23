import { z } from 'zod';
import {
  COMPETITOR_STATUSES,
  INFLUENCE_LEVELS,
  OPPORTUNITY_LOST_REASONS,
  OPPORTUNITY_OUTCOMES,
  OPPORTUNITY_PARAMETER_INFLUENCE,
  OPPORTUNITY_SOURCES,
  OPPORTUNITY_STAGES,
  STAKEHOLDER_ATTITUDES,
  STAKEHOLDER_ROLES,
} from '../enums/sales';
import {
  businessDateSchema,
  nonNegativeCentsSchema,
  positiveCentsSchema,
  rowVersionSchema,
} from './common';

export const opportunityStageSchema = z.enum(OPPORTUNITY_STAGES);
export const opportunityOutcomeSchema = z.enum(OPPORTUNITY_OUTCOMES);
export const parameterInfluenceSchema = z.enum(OPPORTUNITY_PARAMETER_INFLUENCE);
export const opportunitySourceSchema = z.enum(OPPORTUNITY_SOURCES);
export const lostReasonSchema = z.enum(OPPORTUNITY_LOST_REASONS);

export const opportunityProductPublicSchema = z.object({
  id: z.number().int().positive(),
  productId: z.number().int().positive(),
  quantity: z.number().int().positive(),
  estimatedUnitPriceCents: nonNegativeCentsSchema,
  solutionRole: z.string().nullable(),
  remark: z.string().nullable(),
});
export type OpportunityProductPublic = z.infer<typeof opportunityProductPublicSchema>;

export const stakeholderPublicSchema = z.object({
  contactId: z.number().int().positive(),
  role: z.enum(STAKEHOLDER_ROLES),
  influenceLevel: z.enum(INFLUENCE_LEVELS),
  attitude: z.enum(STAKEHOLDER_ATTITUDES),
  remark: z.string().nullable(),
});
export type StakeholderPublic = z.infer<typeof stakeholderPublicSchema>;

export const competitorPublicSchema = z.object({
  id: z.number().int().positive(),
  competitorName: z.string(),
  productText: z.string().nullable(),
  status: z.enum(COMPETITOR_STATUSES),
  strengths: z.string().nullable(),
  weaknesses: z.string().nullable(),
  remark: z.string().nullable(),
});
export type CompetitorPublic = z.infer<typeof competitorPublicSchema>;

export const stageHistoryPublicSchema = z.object({
  id: z.number().int().positive(),
  fromStage: opportunityStageSchema.nullable(),
  toStage: opportunityStageSchema,
  reason: z.string().nullable(),
  changedByAccountId: z.number().int().positive(),
  changedAt: z.string(),
});
export type StageHistoryPublic = z.infer<typeof stageHistoryPublicSchema>;

export const opportunityPublicSchema = z.object({
  id: z.number().int().positive(),
  previousOpportunityId: z.number().int().positive().nullable(),
  organizationUnitId: z.number().int().positive(),
  primaryContactId: z.number().int().positive().nullable(),
  title: z.string(),
  ownerAccountId: z.number().int().positive(),
  status: opportunityOutcomeSchema,
  stage: opportunityStageSchema,
  amountCents: nonNegativeCentsSchema,
  amountOverrideReason: z.string().nullable(),
  expectedCloseDate: businessDateSchema.nullable(),
  winProbability: z.number().int().min(0).max(100),
  probabilityOverrideReason: z.string().nullable(),
  parameterInfluence: parameterInfluenceSchema,
  currentBlocker: z.string().nullable(),
  nextActionSummary: z.string().nullable(),
  nextActionDueDate: businessDateSchema.nullable(),
  lastMeaningfulActivityAt: z.string().nullable(),
  wonDate: businessDateSchema.nullable(),
  lostDate: businessDateSchema.nullable(),
  lostReason: lostReasonSchema.nullable(),
  holdReason: z.string().nullable(),
  resumeDate: businessDateSchema.nullable(),
  projectName: z.string().nullable(),
  projectCode: z.string().nullable(),
  fundingSource: z.string().nullable(),
  sourceLabel: z.string().nullable(),
  source: opportunitySourceSchema,
  remark: z.string().nullable(),
  rowVersion: rowVersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
});
export type OpportunityPublic = z.infer<typeof opportunityPublicSchema>;

/** List row enriched with display names (slice-06 list page). */
export const opportunityListItemSchema = opportunityPublicSchema.extend({
  organizationName: z.string(),
  primaryContactName: z.string().nullable(),
  ownerName: z.string(),
  missingNextAction: z.boolean(),
});
export type OpportunityListItem = z.infer<typeof opportunityListItemSchema>;

export const opportunityTrackingBucketSchema = z.object({
  label: z.string(),
  count: z.number().int().nonnegative(),
  amountCents: nonNegativeCentsSchema,
  /** tracking = active preset/other; won/lost = current-month outcomes. */
  kind: z.enum(['tracking', 'won', 'lost', 'other']),
});
export type OpportunityTrackingBucket = z.infer<typeof opportunityTrackingBucketSchema>;

export const opportunityStatsSchema = z.object({
  /** Active = open/on_hold and not archived. Prev snapshot = as of Beijing month start. */
  activeCount: z.number().int().nonnegative(),
  activeCountPrev: z.number().int().nonnegative(),
  activeAmountCents: nonNegativeCentsSchema,
  activeAmountCentsPrev: nonNegativeCentsSchema,
  /** Open/on_hold deals with expected_close_date inside the Beijing month. */
  monthExpectedCents: nonNegativeCentsSchema,
  /** Prev month forecast: same filter but won deals kept (they materialized). */
  monthExpectedCentsPrev: nonNegativeCentsSchema,
  tracking: z.array(opportunityTrackingBucketSchema),
});
export type OpportunityStats = z.infer<typeof opportunityStatsSchema>;

const createFields = {
  previousOpportunityId: z.number().int().positive().nullable().optional(),
  organizationUnitId: z.number().int().positive().optional(),
  primaryContactId: z.number().int().positive().nullable().optional(),
  title: z.string().max(200).optional(),
  ownerAccountId: z.number().int().positive().optional(),
  stage: opportunityStageSchema.optional(),
  amountCents: nonNegativeCentsSchema.nullable().optional(),
  amountOverrideReason: z.string().max(500).nullable().optional(),
  expectedCloseDate: businessDateSchema.nullable().optional(),
  winProbability: z.number().int().min(0).max(100).optional(),
  probabilityOverrideReason: z.string().max(500).nullable().optional(),
  parameterInfluence: parameterInfluenceSchema.optional(),
  currentBlocker: z.string().max(200).nullable().optional(),
  lostReason: lostReasonSchema.optional(),
  nextActionSummary: z.string().max(500).nullable().optional(),
  nextActionDueDate: businessDateSchema.nullable().optional(),
  projectName: z.string().max(200).nullable().optional(),
  projectCode: z.string().max(100).nullable().optional(),
  fundingSource: z.string().max(200).nullable().optional(),
  sourceLabel: z.string().max(200).nullable().optional(),
  source: opportunitySourceSchema.optional(),
  remark: z.string().max(5000).nullable().optional(),
};

export const createOpportunityRequestSchema = z.object(createFields);
export type CreateOpportunityRequest = z.infer<typeof createOpportunityRequestSchema>;

const patchFields = {
  title: z.string().min(1).max(200),
  ownerAccountId: z.number().int().positive(),
  amountCents: nonNegativeCentsSchema,
  amountOverrideReason: z.string().max(500).nullable(),
  expectedCloseDate: businessDateSchema.nullable(),
  winProbability: z.number().int().min(0).max(100),
  probabilityOverrideReason: z.string().max(500).nullable(),
  parameterInfluence: parameterInfluenceSchema,
  currentBlocker: z.string().max(200).nullable(),
  lostReason: lostReasonSchema,
  nextActionSummary: z.string().max(500).nullable(),
  nextActionDueDate: businessDateSchema.nullable(),
  primaryContactId: z.number().int().positive().nullable(),
  projectName: z.string().max(200).nullable(),
  projectCode: z.string().max(100).nullable(),
  fundingSource: z.string().max(200).nullable(),
  sourceLabel: z.string().max(200).nullable(),
  source: opportunitySourceSchema,
  remark: z.string().max(5000).nullable(),
  organizationUnitId: z.number().int().positive(),
};

export const patchOpportunityRequestSchema = z
  .object(patchFields)
  .partial()
  .extend({ rowVersion: rowVersionSchema });
export type PatchOpportunityRequest = z.infer<typeof patchOpportunityRequestSchema>;

export const changeStageRequestSchema = z.object({
  toStage: opportunityStageSchema,
  rowVersion: rowVersionSchema,
  reason: z.string().max(500).optional(),
  winProbability: z.number().int().min(0).max(100).optional(),
  probabilityOverrideReason: z.string().max(500).optional(),
});
export type ChangeStageRequest = z.infer<typeof changeStageRequestSchema>;

export const holdOpportunityRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  holdReason: z.string().min(1).max(500),
  resumeDate: businessDateSchema.nullable().optional(),
});

export const resumeOpportunityRequestSchema = z.object({
  rowVersion: rowVersionSchema,
});

export const winOpportunityRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  wonDate: businessDateSchema,
});

export const loseOpportunityRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  lostDate: businessDateSchema,
  lostReason: lostReasonSchema,
});

export const reopenOpportunityRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
  title: z.string().min(1).max(200).optional(),
  expectedCloseDate: businessDateSchema.nullable().optional(),
  nextActionSummary: z.string().max(1000).nullable().optional(),
  nextActionDueDate: businessDateSchema.nullable().optional(),
});

export const archiveOpportunityRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const putOpportunityProductsItemSchema = z.object({
  productId: z.number().int().positive(),
  quantity: z.number().int().positive(),
  estimatedUnitPriceCents: nonNegativeCentsSchema,
  solutionRole: z.string().max(200).nullable().optional(),
  remark: z.string().max(1000).nullable().optional(),
});

export const putOpportunityProductsRequestSchema = z.object({
  items: z.array(putOpportunityProductsItemSchema).max(200),
  rowVersion: rowVersionSchema,
});

export const putStakeholdersItemSchema = z.object({
  contactId: z.number().int().positive(),
  roles: z.array(z.enum(STAKEHOLDER_ROLES)).min(1).max(STAKEHOLDER_ROLES.length),
  influenceLevel: z.enum(INFLUENCE_LEVELS).optional(),
  attitude: z.enum(STAKEHOLDER_ATTITUDES).optional(),
  remark: z.string().max(1000).nullable().optional(),
});

export const putStakeholdersRequestSchema = z.object({
  items: z.array(putStakeholdersItemSchema).max(100),
  rowVersion: rowVersionSchema,
});

export const createCompetitorRequestSchema = z.object({
  competitorName: z.string().min(1).max(200),
  productText: z.string().max(300).nullable().optional(),
  status: z.enum(COMPETITOR_STATUSES).optional(),
  strengths: z.string().max(2000).nullable().optional(),
  weaknesses: z.string().max(2000).nullable().optional(),
  remark: z.string().max(1000).nullable().optional(),
});

export const patchCompetitorRequestSchema = createCompetitorRequestSchema.partial();

/** Positive safe-integer price used by derived amount math (kept for future reuse). */
export const unitPriceSchema = positiveCentsSchema;

export const opportunityListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  q: z.string().max(100).optional(),
  organizationUnitId: z.coerce.number().int().positive().optional(),
  ownerAccountId: z.coerce.number().int().positive().optional(),
  stage: opportunityStageSchema.optional(),
  status: opportunityOutcomeSchema.optional(),
  trackingStatus: z.string().max(200).optional(),
  source: opportunitySourceSchema.optional(),
  parameterInfluence: parameterInfluenceSchema.optional(),
  productId: z.coerce.number().int().positive().optional(),
  expectedCloseFrom: businessDateSchema.optional(),
  expectedCloseTo: businessDateSchema.optional(),
  missingNextAction: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  archived: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type OpportunityListQuery = z.infer<typeof opportunityListQuerySchema>;

export const opportunityDetailSchema = opportunityPublicSchema.extend({
  organizationName: z.string(),
  primaryContactName: z.string().nullable(),
  products: z.array(opportunityProductPublicSchema),
  stakeholders: z.array(stakeholderPublicSchema),
  competitors: z.array(competitorPublicSchema),
  warnings: z.array(z.string()),
  missingNextAction: z.boolean(),
});
export type OpportunityDetail = z.infer<typeof opportunityDetailSchema>;

/** Accumulate amount × probability first, then round once to whole fen (frozen rule). */
export function weightedAmountCents(totalAmountTimesProbability: number): number {
  return Math.round(totalAmountTimesProbability / 100);
}
