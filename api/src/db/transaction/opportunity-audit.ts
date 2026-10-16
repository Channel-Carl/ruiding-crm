import { auditObjectSql } from './audit-and-settings';
export const OPPORTUNITY_AUDIT_COLUMNS = {
  id: 'id',
  previousOpportunityId: 'previous_opportunity_id',
  organizationUnitId: 'organization_unit_id',
  primaryContactId: 'primary_contact_id',
  title: 'title',
  ownerAccountId: 'owner_account_id',
  status: 'status',
  stage: 'stage',
  amountCents: 'amount_cents',
  amountOverrideReason: 'amount_override_reason',
  expectedCloseDate: 'expected_close_date',
  winProbability: 'win_probability',
  probabilityOverrideReason: 'probability_override_reason',
  parameterInfluence: 'parameter_influence',
  currentBlocker: 'current_blocker',
  nextActionSummary: 'next_action_summary',
  nextActionDueDate: 'next_action_due_date',
  lastMeaningfulActivityAt: 'last_meaningful_activity_at',
  wonDate: 'won_date',
  lostDate: 'lost_date',
  lostReason: 'lost_reason',
  holdReason: 'hold_reason',
  resumeDate: 'resume_date',
  projectName: 'project_name',
  projectCode: 'project_code',
  fundingSource: 'funding_source',
  sourceLabel: 'source_label',
  source: 'source',
  remark: 'remark',
  rowVersion: 'row_version',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  archivedAt: 'archived_at',
};
export function opportunityStoredSnapshot(
  overrides: Record<string, { sql: string; params?: unknown[] }> = {},
) {
  return auditObjectSql({
    ...Object.fromEntries(
      Object.entries(OPPORTUNITY_AUDIT_COLUMNS).map(([key, column]) => [
        key,
        { sql: `o.${column}` },
      ]),
    ),
    ...overrides,
  });
}
