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
  title: z.string().min(1).max(200),
  amountCents: nonNegativeCentsSchema,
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
  parties: z.array(contractPartyInputSchema).min(1).max(20),
  rowVersion: rowVersionSchema,
});

export const contractItemInputSchema = z.object({
  seqNo: z.number().int().positive(),
  productId: z.number().int().positive().nullable().optional(),
  brandSnapshot: z.string().min(1).max(100),
  modelSnapshot: z.string().min(1).max(100),
  description: z.string().min(1).max(500),
  quantity: z.number().int().positive(),
  unitPriceCents: nonNegativeCentsSchema,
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
