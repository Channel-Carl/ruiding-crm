import { PERMISSION_MODULES } from '@ruiding/shared';
import { toAuditJson } from '../../lib/audit-sanitize';

export function fullAdminPermissions(now: string, adminId: number): Array<{
  sql: string;
  params: unknown[];
}> {
  return PERMISSION_MODULES.map((moduleName) => ({
    sql: `INSERT INTO account_permission (
        account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id
      ) VALUES (?, ?, 1, 1, 1, ?, ?)`,
    params: [adminId, moduleName, now, adminId],
  }));
}

export const DEFAULT_SYSTEM_SETTINGS: Array<{ key: string; value: unknown; description: string }> = [
  {
    key: 'opportunity.stale_days_by_stage',
    value: {
      lead: 30,
      need_confirmed: 30,
      project_formed: 45,
      budget_confirmed: 45,
      solution_proposed: 21,
      spec_aligned: 21,
      procurement: 21,
      commercial: 21,
    },
    description: '各商机阶段停滞天数',
  },
  {
    key: 'notification.warranty_days',
    value: 30,
    description: '保修到期提前提醒天数',
  },
  {
    key: 'notification.task_due_days',
    value: 0,
    description: '待办到期提醒提前天数',
  },
  {
    key: 'security.session_days',
    value: 7,
    description: '会话默认有效天数',
  },
  {
    key: 'company.internal_organization_unit_id',
    value: null,
    description: '内部公司组织节点',
  },
];

export function defaultSettingStatements(now: string, adminId: number): Array<{ sql: string; params: unknown[] }> {
  return DEFAULT_SYSTEM_SETTINGS.map((setting) => ({
    sql: `INSERT INTO system_setting (key, value_json, description, updated_by_account_id, updated_at)
          VALUES (?, ?, ?, ?, ?)`,
    params: [setting.key, JSON.stringify(setting.value), setting.description, adminId, now],
  }));
}

export function auditStatement(input: {
  accountId: number | null;
  action: string;
  entityType: string;
  entityId: number | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  requestId: string;
  ipHash: string | null;
  createdAt: string;
}): { sql: string; params: unknown[] } {
  return {
    sql: `INSERT INTO audit_log (
      account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, ip_hash, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      input.accountId,
      input.action,
      input.entityType,
      input.entityId,
      toAuditJson(input.before),
      toAuditJson(input.after),
      input.reason ?? null,
      input.requestId,
      input.ipHash,
      input.createdAt,
    ],
  };
}
