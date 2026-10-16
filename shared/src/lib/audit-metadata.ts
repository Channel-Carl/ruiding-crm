/** Stored under after_json._audit; never interpreted as a business field diff. */
export const AUDIT_METADATA_KEY = '_audit';
export const AUDIT_SCHEMA_VERSION = 1;

export interface AuditEntityRef {
  entityType: string;
  entityId: number;
}

export interface AuditMetadata {
  schemaVersion: typeof AUDIT_SCHEMA_VERSION;
  operationId: string;
  actor: { kind: 'account'; accountId: number } | { kind: 'system'; jobRunId?: number };
  requestId: string;
  primaryEntity: { entityType: string; entityId: number | null };
  affectedEntities?: AuditEntityRef[];
  causedByOperationId?: string;
  jobRunId?: number;
  sourceAuditLogId?: number;
  sourceOperationId?: string;
  sourceAction?: string;
  idempotency?: { key: string; scope: string; inputDigest: string };
  outcome: 'success' | 'rejected' | 'failed';
}
