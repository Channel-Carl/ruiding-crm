import { sanitizeAuditValue, toAuditJson } from '../../lib/audit-sanitize';
import { AUDIT_METADATA_KEY, AUDIT_SCHEMA_VERSION, type AuditMetadata } from '@ruiding/shared';

/** SQL expressions are internal, parameter-bound identity lookups, never client input. */
export type AuditEntityId = number | null | { sql: string; params: unknown[] };

const SQL_SNAPSHOT = Symbol('auditSqlSnapshot');
type SqlSnapshot = { [SQL_SNAPSHOT]: true; sql: string; params: unknown[] };

/** Domain-owned, explicit column whitelist. Expressions are source code, never request data. */
export function auditObjectSql(
  fields: Record<string, { sql: string; params?: unknown[] }>,
): SqlSnapshot {
  const allowed = Object.keys(sanitizeAuditValue(fields) as Record<string, unknown>);
  return {
    [SQL_SNAPSHOT]: true,
    sql: `json_object(${allowed.map((key) => `'${key.replaceAll("'", "''")}', ${fields[key]!.sql}`).join(', ')})`,
    params: allowed.flatMap((key) => fields[key]!.params ?? []),
  };
}

function snapshotSql(value: unknown) {
  return value && typeof value === 'object' && SQL_SNAPSHOT in value
    ? (value as SqlSnapshot)
    : { sql: '?', params: [toAuditJson(value)] };
}

export type AuditInput = {
  accountId: AuditEntityId;
  action: string;
  entityType: string;
  entityId: AuditEntityId;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  requestId: string;
  ipHash: string | null;
  createdAt: string;
  /** Internal SELECT source for object-level bulk audit; one bounded JSON snapshot per row. */
  rowSource?: { sql: string; params: unknown[] };
  metadata?: Partial<
    Omit<AuditMetadata, 'schemaVersion' | 'actor' | 'requestId' | 'primaryEntity'>
  > & {
    actor?: AuditMetadata['actor'];
  };
};

/** Trusted request/job provenance. Read-only repositories may omit it; writes must supply it. */
export type AuditSource = Pick<AuditInput, 'requestId' | 'ipHash' | 'createdAt' | 'metadata'> & {
  accountId: number | null;
};

export function requireAuditSource(source: AuditSource | undefined): AuditSource {
  if (!source) throw new Error('Audit source is required for writes');
  return source;
}

function auditValues(input: AuditInput) {
  const identity =
    typeof input.entityId === 'object' && input.entityId !== null
      ? input.entityId
      : { sql: '?', params: [input.entityId] };
  const metadata: AuditMetadata = {
    ...input.metadata,
    schemaVersion: AUDIT_SCHEMA_VERSION,
    operationId: input.metadata?.operationId ?? crypto.randomUUID(),
    actor:
      input.metadata?.actor ??
      (typeof input.accountId !== 'number'
        ? { kind: 'system' }
        : { kind: 'account', accountId: input.accountId }),
    requestId: input.requestId,
    primaryEntity: { entityType: input.entityType, entityId: null },
    outcome: input.metadata?.outcome ?? 'success',
  };
  const before = snapshotSql(input.before);
  if (
    input.after !== undefined &&
    input.after !== null &&
    (typeof input.after !== 'object' || Array.isArray(input.after))
  ) {
    throw new TypeError('Audit after snapshot must be an object or null');
  }
  const after = snapshotSql(input.after ?? undefined);
  const accountIdentity =
    typeof input.accountId === 'object' && input.accountId !== null
      ? input.accountId
      : { sql: '?', params: [input.accountId] };
  const resolvedActor =
    typeof input.accountId === 'object' && input.accountId !== null && !input.metadata?.actor;
  return {
    accountIdentity,
    operationId: metadata.operationId,
    identity,
    before,
    afterSql: `json_set(COALESCE(${after.sql}, '{}'), '$.${AUDIT_METADATA_KEY}', json(?), '$.${AUDIT_METADATA_KEY}.primaryEntity.entityId', ${identity.sql}${
      resolvedActor
        ? `, '$.${AUDIT_METADATA_KEY}.actor', json_object('kind', 'account', 'accountId', ${accountIdentity.sql})`
        : ''
    })`,
    afterParams: [
      ...after.params,
      toAuditJson(metadata),
      ...identity.params,
      ...(resolvedActor ? accountIdentity.params : []),
    ],
  };
}

export const DEFAULT_SYSTEM_SETTINGS: Array<{ key: string; value: unknown; description: string }> =
  [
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

export function auditStatement(input: AuditInput): {
  sql: string;
  params: unknown[];
  operationId: string;
} {
  const values = auditValues(input);
  const projection = `${values.accountIdentity.sql}, ?, ?, ${values.identity.sql}, ${values.before.sql}, ${values.afterSql}, ?, ?, ?, ?`;
  return {
    operationId: values.operationId,
    sql: `INSERT INTO audit_log (
      account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, ip_hash, created_at
    ) ${input.rowSource ? `SELECT ${projection} ${input.rowSource.sql}` : `VALUES (${projection})`}`,
    params: [
      ...values.accountIdentity.params,
      input.action,
      input.entityType,
      ...values.identity.params,
      ...values.before.params,
      ...values.afterParams,
      input.reason ?? null,
      input.requestId,
      input.ipHash,
      input.createdAt,
      ...(input.rowSource?.params ?? []),
    ],
  };
}

const GUARDABLE_TABLES: ReadonlySet<string> = new Set([
  'system_feedback',
  'account',
  'product',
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
  'research_topic',
]);

export type AuditVersionGuard = {
  table: string;
  id: number;
  expectedRowVersion: number;
};

export function guardedAuditStatement(
  input: AuditInput & {
    guards: AuditVersionGuard[];
    requireCondition?: { sql: string; params: unknown[] };
  },
): { sql: string; params: unknown[]; operationId: string } {
  if (input.guards.length === 0 && !input.requireCondition) {
    throw new Error('guardedAuditStatement requires a version guard or condition');
  }
  const values = auditValues(input);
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
    operationId: values.operationId,
    sql: `INSERT INTO audit_log (
      account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, ip_hash, created_at
    ) SELECT ${values.accountIdentity.sql}, CASE WHEN ${conditions.join('\n        AND ')} THEN ? ELSE NULL END, ?, ${values.identity.sql}, ${values.before.sql}, ${values.afterSql}, ?, ?, ?, ? ${input.rowSource?.sql ?? ''}`,
    params: [
      ...values.accountIdentity.params,
      ...guardParams,
      input.action,
      input.entityType,
      ...values.identity.params,
      ...values.before.params,
      ...values.afterParams,
      input.reason ?? null,
      input.requestId,
      input.ipHash,
      input.createdAt,
      ...(input.rowSource?.params ?? []),
    ],
  };
}
