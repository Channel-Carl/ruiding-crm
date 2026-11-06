import { z } from 'zod';
import {
  CONTRACT_INVOICE_TYPES,
  CONTRACT_PARTY_ROLES,
  CONTRACT_STATUSES,
  EDITABLE_CONTRACT_PARTY_ROLES,
  PAYMENT_METHODS,
  WARRANTY_START_RULES,
} from '../enums/contract';
import { businessDateSchema, nonNegativeCentsSchema, rowVersionSchema } from './common';

export const contractStatusSchema = z.enum(CONTRACT_STATUSES);
export const contractPartyRoleSchema = z.enum(CONTRACT_PARTY_ROLES);
export const warrantyStartRuleSchema = z.enum(WARRANTY_START_RULES);
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);
export const contractInvoiceTypeSchema = z.enum(CONTRACT_INVOICE_TYPES);

export const contractPublicSchema = z.object({
  id: z.number().int().positive(),
  contractNo: z.string(),
  title: z.string(),
  status: contractStatusSchema,
  signDate: businessDateSchema.nullable(),
  effectiveDate: businessDateSchema.nullable(),
  invoiceDate: businessDateSchema.nullable(),
  invoiceType: contractInvoiceTypeSchema.nullable(),
  invoiceNumber: z.string().nullable(),
  amountCents: nonNegativeCentsSchema,
  actualAmountCents: nonNegativeCentsSchema,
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

export const contractCompletionCheckItemSchema = z.object({
  key: z.enum([
    'title',
    'buyer',
    'end_user',
    'opportunity',
    'items',
    'item_fields',
    'shipment',
    'shipment_fields',
    'warranty_start',
    'warranty_end',
    'asset_serial_no',
    'payment_settlement',
  ]),
  label: z.string(),
});

export const contractCompletionCheckSchema = z.object({
  rowVersion: rowVersionSchema,
  isComplete: z.boolean(),
  missingItems: z.array(contractCompletionCheckItemSchema),
  payment: z.object({
    amountCents: nonNegativeCentsSchema,
    receivedCents: nonNegativeCentsSchema,
    outstandingCents: nonNegativeCentsSchema,
    settled: z.boolean(),
  }),
});
export type ContractCompletionCheck = z.infer<typeof contractCompletionCheckSchema>;

export const createContractRequestSchema = z.object({
  title: z.string().max(200).optional(),
  amountCents: nonNegativeCentsSchema.optional(),
  actualAmountCents: nonNegativeCentsSchema.optional(),
  ownerAccountId: z.number().int().positive().optional(),
  paymentTerms: z.string().max(2000).nullable().optional(),
  deliveryRequirement: z.string().max(2000).nullable().optional(),
  acceptanceRequirement: z.string().max(2000).nullable().optional(),
  opportunityIds: z.array(z.number().int().positive()).max(50).optional(),
});
export type CreateContractRequest = z.infer<typeof createContractRequestSchema>;

const patchFields = {
  title: z.string().min(1).max(200),
  invoiceDate: businessDateSchema.nullable(),
  invoiceType: contractInvoiceTypeSchema.nullable(),
  invoiceNumber: z.string().trim().max(100).nullable(),
  ownerAccountId: z.number().int().positive(),
  paymentTerms: z.string().max(2000).nullable(),
  deliveryRequirement: z.string().max(2000).nullable(),
  acceptanceRequirement: z.string().max(2000).nullable(),
  actualAmountCents: nonNegativeCentsSchema,
};

/** Signed contracts may touch non-financial fields, the tracked actual amount, and completion note. */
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
  role: z.enum(EDITABLE_CONTRACT_PARTY_ROLES),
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
  /** 明细必须来自产品库，手打品牌型号不再被接受。 */
  productId: z.number().int().positive(),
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

/** Date corrections do not reopen signed product/quantity editing. */
export const updateContractItemDeliveryDateSchema = z
  .object({
    requiredDeliveryDate: businessDateSchema.nullable(),
    reason: z.string().trim().min(1).max(500),
    rowVersion: rowVersionSchema,
  })
  .strict();

/** 已签署合同只补产品关联：不允许改数量、单价或任何快照。 */
export const linkContractItemProductRequestSchema = z.object({
  productId: z.number().int().positive(),
  rowVersion: rowVersionSchema,
});

/**
 * A signed contract keeps its commercial lines immutable, but its warranty
 * dates may need correction after delivery.  This deliberately accepts only
 * the two warranty dates, never line-item pricing or quantities.
 */
export const updateContractWarrantyRequestSchema = z
  .object({
    warrantyStart: businessDateSchema.nullable(),
    warrantyEnd: businessDateSchema.nullable(),
    rowVersion: rowVersionSchema,
  })
  .superRefine((value, context) => {
    if (Boolean(value.warrantyStart) !== Boolean(value.warrantyEnd)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: '质保起始和截止日期请同时填写，或同时清空。',
        path: ['warrantyEnd'],
      });
    }
    if (value.warrantyStart && value.warrantyEnd && value.warrantyEnd < value.warrantyStart) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: '质保截止日期不能早于质保起始日期。',
        path: ['warrantyEnd'],
      });
    }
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
  sort: z.enum(['signDate', 'createdAt', 'amountCents', 'title', 'statusProgress']).optional(),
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

export const receivableCluesSchema = z.object({
  overdueInstallments: z.array(
    z.object({
      seqNo: z.number().int(),
      name: z.string(),
      dueDate: businessDateSchema,
      outstandingCents: nonNegativeCentsSchema,
      overdueDays: z.number().int().nonnegative(),
    }),
  ),
  overdueCents: nonNegativeCentsSchema,
  overdueDays: z.number().int().nonnegative(),
  receiptDate: businessDateSchema.nullable(),
  deliveredUnpaidDays: z.number().int().nonnegative(),
  planOverdue: z.boolean(),
  deliveredUnpaid: z.boolean(),
});
export type ReceivableClues = z.infer<typeof receivableCluesSchema>;
export const buyerExposureSchema = z.object({
  buyerId: z.number().int(),
  buyerName: z.string(),
  outstandingCents: nonNegativeCentsSchema,
});
export type BuyerExposure = z.infer<typeof buyerExposureSchema>;

export const contractReceivablePublicSchema = contractPublicSchema.extend({
  clues: receivableCluesSchema.nullable(),
  buyerName: z.string().nullable(),
  receivedTotalCents: nonNegativeCentsSchema,
  outstandingCents: nonNegativeCentsSchema,
});
export type ContractReceivablePublic = z.infer<typeof contractReceivablePublicSchema>;

export const contractReceivableSummarySchema = z.object({
  asOf: businessDateSchema,
  contractCount: z.number().int().nonnegative(),
  paidContractCount: z.number().int().nonnegative(),
  partialContractCount: z.number().int().nonnegative(),
  outstandingContractCount: z.number().int().nonnegative(),
  contractTotalCents: nonNegativeCentsSchema,
  receivedTotalCents: nonNegativeCentsSchema,
  outstandingTotalCents: nonNegativeCentsSchema,
  months: z.array(
    z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      signedCents: nonNegativeCentsSchema,
      /** Effective receipts for contracts signed in this month, regardless of receipt date. */
      receivedCents: nonNegativeCentsSchema,
      /** Effective receipts whose actual received date falls in this month. */
      actualReceivedCents: nonNegativeCentsSchema,
    }),
  ),
  collectionPeriods: z.array(
    z.object({
      key: z.enum(['year', 'month', 'week']),
      dueCents: nonNegativeCentsSchema,
      receivedCents: nonNegativeCentsSchema,
      dueCount: z.number().int().nonnegative(),
      receivedCount: z.number().int().nonnegative(),
    }),
  ),
});
export type ContractReceivableSummary = z.infer<typeof contractReceivableSummarySchema>;

/** List row enriched with display fields for the contracts list page. */
export const contractListItemSchema = contractPublicSchema.extend({
  buyerName: z.string().nullable(),
  endUserName: z.string().nullable(),
  endUserOrganizationId: z.number().int().nullable(),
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
  /** Actual contract amount signed in the current Beijing calendar year. */
  yearSignedActualCents: nonNegativeCentsSchema,
  /** Assets whose warranty ends within 30 days (same caliber as home dashboard). */
  warrantyExpiringCount: z.number().int().nonnegative(),
});
export type ContractStats = z.infer<typeof contractStatsSchema>;

export const contractReceivablesQuerySchema = z.object({
  planOverdueDays: z.coerce.number().int().min(1).max(3650).default(1),
  deliveredUnpaidDays: z.coerce.number().int().min(1).max(3650).default(60),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  outstandingOnly: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  q: z.string().max(100).optional(),
});
