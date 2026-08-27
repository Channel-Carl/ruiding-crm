import { z } from 'zod';
import {
  CONTRACT_PARTY_ROLES,
  CONTRACT_STATUSES,
  PAYMENT_METHODS,
  WARRANTY_START_RULES,
} from '../enums/contract';
import { businessDateSchema, nonNegativeCentsSchema, rowVersionSchema } from './common';

export const contractStatusSchema = z.enum(CONTRACT_STATUSES);
export const contractPartyRoleSchema = z.enum(CONTRACT_PARTY_ROLES);
export const warrantyStartRuleSchema = z.enum(WARRANTY_START_RULES);
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);

export const contractPublicSchema = z.object({
  id: z.number().int().positive(),
  contractNo: z.string(),
  title: z.string(),
  status: contractStatusSchema,
  signDate: businessDateSchema.nullable(),
  effectiveDate: businessDateSchema.nullable(),
  amountCents: nonNegativeCentsSchema,
  ownerAccountId: z.number().int().positive(),
  paymentTerms: z.string().nullable(),
  deliveryRequirement: z.string().nullable(),
  acceptanceRequirement: z.string().nullable(),
  completionNote: z.string().nullable(),
  cancelledReason: z.string().nullable(),
  rowVersion: rowVersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
});
export type ContractPublic = z.infer<typeof contractPublicSchema>;

export const createContractRequestSchema = z.object({
  title: z.string().max(200).optional(),
  amountCents: nonNegativeCentsSchema.optional(),
  ownerAccountId: z.number().int().positive().optional(),
  paymentTerms: z.string().max(2000).nullable().optional(),
  deliveryRequirement: z.string().max(2000).nullable().optional(),
  acceptanceRequirement: z.string().max(2000).nullable().optional(),
  opportunityIds: z.array(z.number().int().positive()).max(50).optional(),
});
export type CreateContractRequest = z.infer<typeof createContractRequestSchema>;

const patchFields = {
  title: z.string().min(1).max(200),
  ownerAccountId: z.number().int().positive(),
  paymentTerms: z.string().max(2000).nullable(),
  deliveryRequirement: z.string().max(2000).nullable(),
  acceptanceRequirement: z.string().max(2000).nullable(),
};

/** Signed contracts may only touch these non-financial fields plus completion note. */
export const patchContractRequestSchema = z
  .object({ ...patchFields, completionNote: z.string().max(2000).nullable() })
  .partial()
  .extend({ rowVersion: rowVersionSchema });

/** Draft-only fields include the financial core. */
export const patchDraftContractRequestSchema = patchContractRequestSchema.and(
  z.object({
    amountCents: nonNegativeCentsSchema.optional(),
  }),
);

export const putContractOpportunitiesRequestSchema = z.object({
  opportunityIds: z.array(z.number().int().positive()).max(50),
  rowVersion: rowVersionSchema,
});

export const contractPartyInputSchema = z.object({
  organizationUnitId: z.number().int().positive(),
  role: contractPartyRoleSchema,
  nameSnapshot: z.string().min(1).max(200),
  addressSnapshot: z.string().max(300).nullable().optional(),
  contactSnapshot: z.string().max(200).nullable().optional(),
});

export const putContractPartiesRequestSchema = z.object({
  parties: z.array(contractPartyInputSchema).max(20),
  rowVersion: rowVersionSchema,
});

export const contractItemInputSchema = z.object({
  seqNo: z.number().int().positive(),
  productId: z.number().int().positive().nullable().optional(),
  brandSnapshot: z.string().max(100).optional(),
  modelSnapshot: z.string().max(100).optional(),
  description: z.string().max(500).optional(),
  quantity: z.number().int().positive().optional(),
  unitPriceCents: nonNegativeCentsSchema.optional(),
  warrantyMonths: z.number().int().min(0).max(240).optional(),
  warrantyStartRule: warrantyStartRuleSchema.optional(),
  specifiedWarrantyStartDate: businessDateSchema.nullable().optional(),
});

export const putContractItemsRequestSchema = z.object({
  items: z.array(contractItemInputSchema).max(200),
  rowVersion: rowVersionSchema,
});

export const signContractRequestSchema = z.object({
  signDate: businessDateSchema,
  effectiveDate: businessDateSchema.nullable().optional(),
  markLinkedOpportunitiesWon: z.boolean().optional(),
  rowVersion: rowVersionSchema,
});

export const completeContractRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  completionNote: z.string().min(1, '提前完成必须填写说明').max(2000).optional(),
  overrideUnmetConditions: z.boolean().optional(),
});

export const cancelContractRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
  forceWithOutstandingFinancialRecords: z.boolean().optional(),
});

export const archiveContractRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const contractListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  q: z.string().max(100).optional(),
  organizationUnitId: z.coerce.number().int().positive().optional(),
  opportunityId: z.coerce.number().int().positive().optional(),
  endUserOrganizationId: z.coerce.number().int().positive().optional(),
  ownerAccountId: z.coerce.number().int().positive().optional(),
  status: contractStatusSchema.optional(),
  signDateFrom: businessDateSchema.optional(),
  signDateTo: businessDateSchema.optional(),
  hasOverdue: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  archived: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

export const contractShipmentPublicSchema = z.object({
  id: z.number().int().positive(),
  contractId: z.number().int().positive(),
  trackingNo: z.string().nullable(),
  shippedAt: businessDateSchema.nullable(),
  recipientAddress: z.string().nullable(),
  recipientContact: z.string().nullable(),
  remark: z.string().nullable(),
  rowVersion: rowVersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ContractShipmentPublic = z.infer<typeof contractShipmentPublicSchema>;

export const contractShipmentInputSchema = z.object({
  trackingNo: z.string().max(100).nullable().optional(),
  shippedAt: businessDateSchema.nullable().optional(),
  recipientAddress: z.string().max(500).nullable().optional(),
  recipientContact: z.string().max(200).nullable().optional(),
  remark: z.string().max(500).nullable().optional(),
});

export const putContractShipmentsRequestSchema = z.object({
  items: z.array(contractShipmentInputSchema).max(50),
  rowVersion: rowVersionSchema,
});

export const contractReceivablePublicSchema = contractPublicSchema.extend({
  receivedTotalCents: nonNegativeCentsSchema,
  outstandingCents: nonNegativeCentsSchema,
});
export type ContractReceivablePublic = z.infer<typeof contractReceivablePublicSchema>;

/** List row enriched with display fields for the contracts list page. */
export const contractListItemSchema = contractPublicSchema.extend({
  buyerName: z.string().nullable(),
  opportunityTitle: z.string().nullable(),
  opportunityExtraCount: z.number().int().nonnegative(),
  /** Latest computable warranty end across items (specified-start rule only). */
  warrantyEnd: businessDateSchema.nullable(),
  receivedCents: nonNegativeCentsSchema,
  receivedPct: z.number().min(0).max(100),
  ownerName: z.string(),
});
export type ContractListItem = z.infer<typeof contractListItemSchema>;

export const contractStatsCardSchema = z.object({
  value: nonNegativeCentsSchema,
  previousValue: nonNegativeCentsSchema,
  deltaPct: z.number().nullable(),
});
export type ContractStatsCard = z.infer<typeof contractStatsCardSchema>;

export const contractStatsSchema = z.object({
  asOf: businessDateSchema,
  total: contractStatsCardSchema,
  performing: contractStatsCardSchema,
  /** Amount signed (signed/performing/completed) inside the Beijing month. */
  monthSignedCents: contractStatsCardSchema,
  /** Assets whose warranty ends within 30 days (same caliber as home dashboard). */
  warrantyExpiringCount: z.number().int().nonnegative(),
});
export type ContractStats = z.infer<typeof contractStatsSchema>;

export const contractReceivablesQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  outstandingOnly: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  q: z.string().max(100).optional(),
});
