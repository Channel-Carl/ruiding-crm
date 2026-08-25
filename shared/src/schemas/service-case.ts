import { z } from 'zod';
import {
  CHARGE_TYPES,
  SERVICE_ACTION_TYPES,
  SERVICE_CASE_STATUSES,
  SERVICE_CASE_TYPES,
} from '../enums/asset-service';
import { businessDateSchema, nonNegativeCentsSchema, positiveCentsSchema, rowVersionSchema, utcDateTimeSchema } from './common';

export const serviceCaseTypeSchema = z.enum(SERVICE_CASE_TYPES);
export const serviceCaseStatusSchema = z.enum(SERVICE_CASE_STATUSES);
export const chargeTypeSchema = z.enum(CHARGE_TYPES);
export const serviceActionTypeSchema = z.enum(SERVICE_ACTION_TYPES);

export const serviceCasePublicSchema = z.object({
  id: z.number().int().positive(),
  caseNo: z.string(),
  assetId: z.number().int().positive(),
  relatedCaseId: z.number().int().positive().nullable(),
  reportedByContactId: z.number().int().positive().nullable(),
  type: serviceCaseTypeSchema,
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
  status: serviceCaseStatusSchema,
  subject: z.string(),
  problemDescription: z.string(),
  ownerAccountId: z.number().int().positive(),
  reportedAt: utcDateTimeSchema,
  scheduledAt: utcDateTimeSchema.nullable(),
  resolvedAt: utcDateTimeSchema.nullable(),
  closedAt: utcDateTimeSchema.nullable(),
  chargeType: chargeTypeSchema,
  estimatedFeeCents: nonNegativeCentsSchema.nullable(),
  actualFeeCents: nonNegativeCentsSchema.nullable(),
  resolution: z.string().nullable(),
  cancelReason: z.string().nullable(),
  rowVersion: rowVersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
});
export type ServiceCasePublic = z.infer<typeof serviceCasePublicSchema>;

const createFields = {
  assetId: z.number().int().positive(),
  relatedCaseId: z.number().int().positive().nullable().optional(),
  reportedByContactId: z.number().int().positive().nullable().optional(),
  type: serviceCaseTypeSchema,
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  subject: z.string().min(1).max(200),
  problemDescription: z.string().min(1).max(10000),
  ownerAccountId: z.number().int().positive().optional(),
  scheduledAt: utcDateTimeSchema.nullable().optional(),
};

export const createServiceCaseRequestSchema = z.object(createFields);
export type CreateServiceCaseRequest = z.infer<typeof createServiceCaseRequestSchema>;

const patchFields = {
  type: serviceCaseTypeSchema,
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
  subject: z.string().min(1).max(200),
  problemDescription: z.string().min(1).max(10000),
  ownerAccountId: z.number().int().positive(),
  scheduledAt: utcDateTimeSchema.nullable(),
  chargeType: chargeTypeSchema,
  estimatedFeeCents: nonNegativeCentsSchema.nullable(),
  actualFeeCents: nonNegativeCentsSchema.nullable(),
};

export const patchServiceCaseRequestSchema = z
  .object(patchFields)
  .partial()
  .extend({ rowVersion: rowVersionSchema });

/** status transitions via change-status; resolve/close/cancel have dedicated payloads */
export const changeServiceStatusRequestSchema = z.object({
  toStatus: serviceCaseStatusSchema,
  reason: z.string().max(500).optional(),
  rowVersion: rowVersionSchema,
});

export const resolveServiceCaseRequestSchema = z.object({
  resolution: z.string().min(1, '解决方案必填').max(5000),
  resolvedAt: businessDateSchema.optional(),
  rowVersion: rowVersionSchema,
});

export const closeServiceCaseRequestSchema = z.object({
  confirmedComplete: z.literal(true),
  rowVersion: rowVersionSchema,
});

export const cancelServiceCaseRequestSchema = z.object({
  reason: z.string().min(1).max(500),
  rowVersion: rowVersionSchema,
});

export const followUpServiceCaseRequestSchema = z.object({
  subject: z.string().min(1).max(200),
  problemDescription: z.string().min(1).max(10000),
  rowVersion: rowVersionSchema,
});

export const serviceActionPublicSchema = z.object({
  id: z.number().int().positive(),
  serviceCaseId: z.number().int().positive(),
  actionAt: utcDateTimeSchema,
  handlerAccountId: z.number().int().positive(),
  actionType: serviceActionTypeSchema,
  description: z.string(),
  result: z.string().nullable(),
  nextAction: z.string().nullable(),
  voidedAt: utcDateTimeSchema.nullable(),
  voidReason: z.string().nullable(),
  createdAt: z.string(),
});
export type ServiceActionPublic = z.infer<typeof serviceActionPublicSchema>;

export const createActionRequestSchema = z.object({
  actionAt: utcDateTimeSchema,
  actionType: serviceActionTypeSchema,
  description: z.string().min(1).max(10000),
  result: z.string().max(5000).nullable().optional(),
  nextAction: z.string().max(500).nullable().optional(),
  createTask: z
    .object({
      title: z.string().min(1).max(200),
      dueAt: utcDateTimeSchema,
      assigneeAccountId: z.number().int().positive().optional(),
    })
    .nullable()
    .optional(),
});
export type CreateServiceActionRequest = z.infer<typeof createActionRequestSchema>;

export const voidServiceActionRequestSchema = z.object({
  reason: z.string().min(1).max(500),
});

export const servicePartInputSchema = z.object({
  productId: z.number().int().positive().nullable().optional(),
  partName: z.string().min(1).max(200),
  quantity: z.number().int().positive(),
  unitPriceCents: nonNegativeCentsSchema,
  remark: z.string().max(500).nullable().optional(),
});
