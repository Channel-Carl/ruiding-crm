import { PERMISSION_MODULES } from '@ruiding/shared';
import { toAuditJson } from '../../lib/audit-sanitize';

export function fullAdminPermissions(
  now: string,
  adminId: number,
): Array<{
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

export const DEFAULT_SYSTEM_SETTINGS: Array<{ key: string; value: unknown; description: string }> =
  [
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
      description: '【已废弃 2026-09-07】原 8 阶段看板停滞阈值，不再读取',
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
      key: 'security.super_admin_account_id',
      value: null,
      description: '最高管理者账号 ID',
    },
    {
      key: 'company.internal_organization_unit_id',
      value: null,
      description: '本公司内部机构',
    },
  ];

export function defaultSettingStatements(
  now: string,
  adminId: number,
): Array<{ sql: string; params: unknown[] }> {
  return DEFAULT_SYSTEM_SETTINGS.map((setting) => ({
    sql: `INSERT INTO system_setting (key, value_json, description, updated_by_account_id, updated_at)
          VALUES (?, ?, ?, ?, ?)`,
    params: [
      setting.key,
      JSON.stringify(setting.key === 'security.super_admin_account_id' ? adminId : setting.value),
      setting.description,
      adminId,
      now,
    ],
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

const GUARDABLE_TABLES: ReadonlySet<string> = new Set([
  'account',
  'contact',
  'organization_unit',
  'opportunity',
  'activity',
  'task',
  'contract',
  'payment_installment',
  'payment_receipt',
  'asset',
  'service_case',
]);

export type AuditVersionGuard = {
  table: string;
  id: number;
  expectedRowVersion: number;
};

export function guardedAuditStatement(input: {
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
  guards: AuditVersionGuard[];
  requireCondition?: { sql: string; params: unknown[] };
}): { sql: string; params: unknown[] } {
  if (input.guards.length === 0) {
    throw new Error('guardedAuditStatement requires at least one version guard');
  }
  for (const guard of input.guards) {
    if (!GUARDABLE_TABLES.has(guard.table)) {
      throw new Error(`guardedAuditStatement received non-whitelisted table: ${guard.table}`);
    }
  }
  const guardParams: unknown[] = [];
  const conditions = input.guards.map((guard) => {
    guardParams.push(guard.id, guard.expectedRowVersion);
    return `(SELECT row_version FROM ${guard.table} WHERE id = ?) = ?`;
  });
  if (input.requireCondition) {
    guardParams.push(...input.requireCondition.params);
    conditions.push(`(${input.requireCondition.sql})`);
  }
  return {
    sql: `INSERT INTO audit_log (
      account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, ip_hash, created_at
    ) SELECT ?, CASE WHEN ${conditions.join('\n        AND ')} THEN ? ELSE NULL END, ?, ?, ?, ?, ?, ?, ?, ?`,
    params: [
      input.accountId,
      ...guardParams,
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
