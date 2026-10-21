import { z } from 'zod';

export const foundationQualityCodeSchema = z.enum([
  'contact_without_primary',
  'key_org_without_owner',
  'contact_without_channel',
  'duplicate_organization',
  'duplicate_contact',
]);

export type FoundationQualityCode = z.infer<typeof foundationQualityCodeSchema>;

export const foundationQualityIssueSchema = z.object({
  code: foundationQualityCodeSchema,
  title: z.string(),
  entityType: z.enum(['contact', 'organization_unit']),
  entityId: z.number().int().positive(),
  name: z.string(),
  summary: z.string(),
  href: z.string(),
  ownerAccountId: z.number().int().positive().nullable(),
});

export type FoundationQualityIssue = z.infer<typeof foundationQualityIssueSchema>;

export const foundationDashboardSchema = z.object({
  keyOrganizationCount: z.number().int().nonnegative(),
  organizationsWithContactsEntered: z.number().int().nonnegative(),
  contactCount: z.number().int().nonnegative(),
  recentOrganizations: z.array(
    z.object({
      id: z.number().int().positive(),
      name: z.string(),
      createdAt: z.string(),
    }),
  ),
  recentContacts: z.array(
    z.object({
      id: z.number().int().positive(),
      name: z.string(),
      createdAt: z.string(),
    }),
  ),
  myQualityIssues: z.array(foundationQualityIssueSchema),
  qualityIssueTotal: z.number().int().nonnegative(),
  canViewCustomerMap: z.boolean(),
});

export type FoundationDashboard = z.infer<typeof foundationDashboardSchema>;

export const auditFieldDiffSchema = z.object({
  field: z.string(),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
});

export const auditEntityFilterSchema = z
  .object({
    entityType: z.string().min(1).max(100).optional(),
    entityId: z.coerce.number().int().positive().safe().optional(),
  })
  .refine((value) => value.entityId === undefined || !!value.entityType, {
    message: '按对象编号查询时必须指定对象类型',
    path: ['entityType'],
  });

export const auditLogPublicSchema = z.object({
  id: z.number().int().positive(),
  accountId: z.number().int().positive().nullable(),
  accountDisplayName: z.string().nullable().optional(),
  accountUsername: z.string().nullable().optional(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.number().int().positive().nullable(),
  entityTitle: z.string().nullable().optional(),
  reason: z.string().nullable(),
  requestId: z.string(),
  createdAt: z.string(),
  diffs: z.array(auditFieldDiffSchema),
  undo: z
    .object({
      status: z.enum(['available', 'processed']),
      auditLogId: z.number().int().positive().nullable(),
    })
    .optional(),
});

export type AuditLogPublic = z.infer<typeof auditLogPublicSchema>;

export const auditTraceSchema = z.object({
  schemaVersion: z.literal(1),
  operationId: z.string().min(1).max(200),
  actor: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('account'), accountId: z.number().int().positive() }),
    z.object({ kind: z.literal('system'), jobRunId: z.number().int().positive().optional() }),
  ]),
  causedByOperationId: z.string().min(1).max(200).optional(),
  jobRunId: z.number().int().positive().optional(),
  sourceAuditLogId: z.number().int().positive().optional(),
  sourceOperationId: z.string().min(1).max(200).optional(),
  sourceAction: z.string().optional(),
  outcome: z.enum(['success', 'rejected', 'failed']),
});
export type AuditTrace = z.infer<typeof auditTraceSchema>;
export const auditLogDetailSchema = auditLogPublicSchema.extend({
  trace: auditTraceSchema.nullable(),
  snapshots: z.object({ before: z.unknown(), after: z.unknown() }),
});
export type AuditLogDetail = z.infer<typeof auditLogDetailSchema>;
export const auditRelationQuerySchema = z.object({
  kind: z.enum(['operation', 'entity']).default('operation'),
  beforeId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type AuditRelatedLogs = {
  items: AuditLogPublic[];
  page: { nextBeforeId: number | null; limit: number };
};
