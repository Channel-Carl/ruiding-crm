import { z } from 'zod';
import {
  businessDateSchema,
  positiveCentsSchema,
  rowVersionSchema,
  utcDateTimeSchema,
} from './common';
import { paymentMethodSchema } from './contract';

export const installmentPublicSchema = z.object({
  id: z.number().int().positive(),
  contractId: z.number().int().positive(),
  seqNo: z.number().int().positive(),
  name: z.string(),
  dueDate: businessDateSchema,
  amountCents: positiveCentsSchema,
  conditionText: z.string().nullable(),
  cancelledAt: utcDateTimeSchema.nullable(),
  cancelReason: z.string().nullable(),
  rowVersion: rowVersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InstallmentPublic = z.infer<typeof installmentPublicSchema>;

/** Computed at query time; never stored. */
export const installmentStatusSchema = z.enum(['upcoming', 'due', 'partial', 'paid', 'overdue']);

export const installmentWithDerivedSchema = installmentPublicSchema.extend({
  status: installmentStatusSchema,
  receivedCents: z.number().int().nonnegative(),
  outstandingCents: z.number().int().nonnegative(),
  overdueDays: z.number().int().nonnegative(),
});
export type InstallmentWithDerived = z.infer<typeof installmentWithDerivedSchema>;

export const installmentItemSchema = z.object({
  seqNo: z.number().int().positive(),
  name: z.string().min(1).max(200),
  dueDate: businessDateSchema,
  amountCents: positiveCentsSchema,
  conditionText: z.string().max(500).nullable().optional(),
});

export const createInstallmentRequestSchema = installmentItemSchema;

export const putInstallmentsRequestSchema = z.object({
  items: z.array(installmentItemSchema).max(100),
  rowVersion: rowVersionSchema,
});

export const patchInstallmentRequestSchema = z
  .object({
    dueDate: businessDateSchema,
    reason: z.string().min(1).max(500),
  })
  .extend({ rowVersion: rowVersionSchema });

export const cancelInstallmentRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const restoreInstallmentRequestSchema = z.object({
  rowVersion: rowVersionSchema,
});

export const receiptPublicSchema = z.object({
  id: z.number().int().positive(),
  paymentInstallmentId: z.number().int().positive(),
  receivedDate: businessDateSchema,
  amountCents: positiveCentsSchema,
  method: paymentMethodSchema,
  referenceNo: z.string().nullable(),
  remark: z.string().nullable(),
  reversalOfReceiptId: z.number().int().positive().nullable(),
  voidedAt: utcDateTimeSchema.nullable(),
  voidReason: z.string().nullable(),
  createdAt: z.string(),
});
export type ReceiptPublic = z.infer<typeof receiptPublicSchema>;

export const createReceiptRequestSchema = z.object({
  receivedDate: businessDateSchema.optional(),
  amountCents: positiveCentsSchema,
  method: paymentMethodSchema.optional(),
  referenceNo: z.string().max(100).nullable().optional(),
  remark: z.string().max(500).nullable().optional(),
  idempotencyKey: z.string().uuid(),
});
export const voidReceiptRequestSchema = z.object({
  rowVersionless: z.literal(true).optional(),
  reason: z.string().min(1).max(500),
});

export const reverseReceiptRequestSchema = z.object({
  receivedDate: businessDateSchema,
  reason: z.string().min(1).max(500),
});

export const paymentsLedgerQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  contractNo: z.string().max(20).optional(),
  organizationUnitId: z.coerce.number().int().positive().optional(),
  ownerAccountId: z.coerce.number().int().positive().optional(),
  status: installmentStatusSchema.optional(),
  dueFrom: businessDateSchema.optional(),
  dueTo: businessDateSchema.optional(),
  receivedFrom: businessDateSchema.optional(),
  receivedTo: businessDateSchema.optional(),
});
