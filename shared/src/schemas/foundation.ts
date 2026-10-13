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
});

export type AuditLogPublic = z.infer<typeof auditLogPublicSchema>;
