import { auditObjectSql } from './audit-and-settings';

export const TASK_AUDIT_COLUMNS = {
  id: 'id',
  title: 'title',
  description: 'description',
  assigneeAccountId: 'assignee_account_id',
  dueAt: 'due_at',
  priority: 'priority',
  status: 'status',
  completedAt: 'completed_at',
  organizationUnitId: 'organization_unit_id',
  contactId: 'contact_id',
  opportunityId: 'opportunity_id',
  serviceCaseId: 'service_case_id',
  sourceActivityId: 'source_activity_id',
  parentTaskId: 'parent_task_id',
  createdByAccountId: 'created_by_account_id',
  rowVersion: 'row_version',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  archivedAt: 'archived_at',
};

export function taskStoredSnapshot() {
  return auditObjectSql(
    Object.fromEntries(
      Object.entries(TASK_AUDIT_COLUMNS).map(([key, column]) => [key, { sql: `t.${column}` }]),
    ),
  );
}
