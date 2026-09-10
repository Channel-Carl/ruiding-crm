import { z } from 'zod';

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '请选择有效日期');

export const affiliationPublicSchema = z.object({
  id: z.number().int().positive(),
  organizationUnitId: z.number().int().positive(),
  organizationPath: z.array(z.string()).optional(),
  position: z.string().nullable(),
  isPrimary: z.boolean(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
});

export type AffiliationPublic = z.infer<typeof affiliationPublicSchema>;

export const contactPublicSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  title: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  wechat: z.string().nullable(),
  officeAddress: z.string().nullable(),
  profileSummary: z.string().nullable(),
  ownerAccountId: z.number().int().positive().nullable(),
  lastContactAt: z.string().nullable(),
  remark: z.string().nullable(),
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  primaryOrganizationPath: z.array(z.string()).optional(),
  topicIds: z.array(z.number().int().positive()).optional(),
});

export type ContactPublic = z.infer<typeof contactPublicSchema>;

export const createAffiliationRequestSchema = z.object({
  organizationUnitId: z.number().int().positive(),
  position: z.string().max(100).nullable().optional(),
  isPrimary: z.boolean().optional(),
  startDate: isoDateSchema.nullable().optional(),
  endDate: isoDateSchema.nullable().optional(),
});

export const createContactRequestSchema = z.object({
  name: z.string().max(100).optional(),
  title: z.string().max(100).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
  email: z.string().max(200).nullable().optional(),
  wechat: z.string().max(100).nullable().optional(),
  officeAddress: z.string().max(300).nullable().optional(),
  profileSummary: z.string().max(2000).nullable().optional(),
  ownerAccountId: z.number().int().positive().nullable().optional(),
  remark: z.string().max(2000).nullable().optional(),
  confirmDuplicate: z.boolean().optional(),
  affiliation: createAffiliationRequestSchema.optional(),
});

export const patchContactRequestSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  title: z.string().max(100).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
  email: z.string().max(200).nullable().optional(),
  wechat: z.string().max(100).nullable().optional(),
  officeAddress: z.string().max(300).nullable().optional(),
  profileSummary: z.string().max(2000).nullable().optional(),
  ownerAccountId: z.number().int().positive().nullable().optional(),
  remark: z.string().max(2000).nullable().optional(),
  confirmDuplicate: z.boolean().optional(),
  rowVersion: z.number().int().positive(),
});

export const patchAffiliationRequestSchema = z.object({
  position: z.string().max(100).nullable().optional(),
  isPrimary: z.boolean().optional(),
  startDate: isoDateSchema.nullable().optional(),
  endDate: isoDateSchema.nullable().optional(),
});

export const endAffiliationRequestSchema = z.object({
  endDate: isoDateSchema,
});

export const putContactTopicsRequestSchema = z.object({
  rowVersion: z.number().int().positive(),
  topicIds: z.array(z.number().int().positive()),
});

export const mergeContactRequestSchema = z.object({
  targetId: z.number().int().positive(),
  rowVersion: z.number().int().positive(),
  targetRowVersion: z.number().int().positive(),
  previewHash: z.string().min(16).max(128),
  reason: z.string().min(1).max(500),
});

export const contactStatCardSchema = z.object({
  value: z.number().int().nonnegative(),
  /** Value at the end of the previous month. */
  previousValue: z.number().int().nonnegative(),
  /** Basis points (1/10000); null when previous is zero. */
  deltaPct: z.number().int().nullable(),
});

export const contactStatsSchema = z.object({
  asOf: z.string(),
  total: contactStatCardSchema,
  active: contactStatCardSchema,
  archived: contactStatCardSchema,
});

export type ContactStatCard = z.infer<typeof contactStatCardSchema>;
export type ContactStats = z.infer<typeof contactStatsSchema>;
