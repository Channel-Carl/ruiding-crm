import { z } from 'zod';
import {
  NEED_BUDGET_STATUSES,
  NEED_FULFILLMENT_RESULTS,
  NEED_PROCUREMENT_METHODS,
  NEED_STATUSES,
} from '../enums/sales';
import { businessDateSchema, nonNegativeCentsSchema, rowVersionSchema } from './common';

export const needBudgetStatusSchema = z.enum(NEED_BUDGET_STATUSES);
export const needProcurementMethodSchema = z.enum(NEED_PROCUREMENT_METHODS);
export const needStatusSchema = z.enum(NEED_STATUSES);
export const needFulfillmentResultSchema = z.enum(NEED_FULFILLMENT_RESULTS);

export const procurementNeedPublicSchema = z.object({
  id: z.number().int().positive(),
  researchProjectId: z.number().int().positive().nullable(),
  organizationUnitId: z.number().int().positive(),
  primaryContactId: z.number().int().positive().nullable(),
  title: z.string(),
  researchPurpose: z.string().nullable(),
  technicalRequirements: z.string().nullable(),
  budgetSource: z.string().nullable(),
  budgetStatus: needBudgetStatusSchema,
  budgetCents: nonNegativeCentsSchema.nullable(),
  budgetExpectedDate: businessDateSchema.nullable(),
  expectedPurchaseDate: businessDateSchema.nullable(),
  procurementMethod: needProcurementMethodSchema,
  status: needStatusSchema,
  fulfillmentResult: needFulfillmentResultSchema.nullable(),
  fulfilledDate: businessDateSchema.nullable(),
  currentBlocker: z.string().nullable(),
  ownerAccountId: z.number().int().positive(),
  rowVersion: rowVersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
});
export type ProcurementNeedPublic = z.infer<typeof procurementNeedPublicSchema>;

export const createProcurementNeedRequestSchema = z.object({
  researchProjectId: z.number().int().positive().nullable().optional(),
  organizationUnitId: z.number().int().positive(),
  primaryContactId: z.number().int().positive().nullable().optional(),
  title: z.string().min(1).max(200),
  researchPurpose: z.string().max(5000).nullable().optional(),
  technicalRequirements: z.string().max(5000).nullable().optional(),
  budgetSource: z.string().max(200).nullable().optional(),
  budgetStatus: needBudgetStatusSchema.optional(),
  budgetCents: nonNegativeCentsSchema.nullable().optional(),
  budgetExpectedDate: businessDateSchema.nullable().optional(),
  expectedPurchaseDate: businessDateSchema.nullable().optional(),
  procurementMethod: needProcurementMethodSchema.optional(),
  ownerAccountId: z.number().int().positive().optional(),
});

const needPatchFields = {
  researchProjectId: z.number().int().positive().nullable(),
  primaryContactId: z.number().int().positive().nullable(),
  title: z.string().min(1).max(200),
  researchPurpose: z.string().max(5000).nullable(),
  technicalRequirements: z.string().max(5000).nullable(),
  budgetSource: z.string().max(200).nullable(),
  budgetStatus: needBudgetStatusSchema,
  budgetCents: nonNegativeCentsSchema.nullable(),
  budgetExpectedDate: businessDateSchema.nullable(),
  expectedPurchaseDate: businessDateSchema.nullable(),
  procurementMethod: needProcurementMethodSchema,
  currentBlocker: z.string().max(1000).nullable(),
};

export const patchProcurementNeedRequestSchema = z
  .object(needPatchFields)
  .partial()
  .extend({
    rowVersion: rowVersionSchema,
  });

export const fulfillNeedRequestSchema = z.object({
  fulfillmentResult: needFulfillmentResultSchema,
  fulfilledDate: businessDateSchema,
  rowVersion: rowVersionSchema,
});

export const reopenNeedRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const cancelNeedRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const archiveProcurementNeedRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const putNeedTopicsRequestSchema = z.object({
  topicIds: z.array(z.number().int().positive()),
  rowVersion: rowVersionSchema,
});

export const procurementNeedDetailSchema = procurementNeedPublicSchema.extend({
  topicIds: z.array(z.number().int().positive()),
  organizationName: z.string(),
  projectName: z.string().nullable(),
  primaryContactName: z.string().nullable(),
  opportunityCount: z.number().int().nonnegative(),
  openOpportunityCount: z.number().int().nonnegative(),
  activityCount: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
});
export type ProcurementNeedDetail = z.infer<typeof procurementNeedDetailSchema>;

export const procurementNeedListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  q: z.string().max(100).optional(),
  organizationUnitId: z.coerce.number().int().positive().optional(),
  ownerAccountId: z.coerce.number().int().positive().optional(),
  status: needStatusSchema.optional(),
  topicId: z.coerce.number().int().positive().optional(),
  budgetStatus: needBudgetStatusSchema.optional(),
  procurementMethod: needProcurementMethodSchema.optional(),
  purchaseDateFrom: businessDateSchema.optional(),
  purchaseDateTo: businessDateSchema.optional(),
  archived: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type ProcurementNeedListQuery = z.infer<typeof procurementNeedListQuerySchema>;
