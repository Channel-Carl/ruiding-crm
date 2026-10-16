import { auditStatement } from '../../db/transaction/audit-and-settings';

/** Called before the matching session UPDATE in the same account/security transaction. */
export function sessionRevocationAudit(input: {
  accountId: number;
  actorAccountId: number;
  excludeSessionId?: number;
  reason: string;
  operationId: string;
  now: string;
  requestId: string;
  ipHash: string | null;
}) {
  return auditStatement({
    accountId: input.actorAccountId,
    action: 'session.revoke',
    entityType: 'session',
    entityId: { sql: 'session.id', params: [] },
    before: { revokedAt: null, revokeReason: null },
    after: { revokedAt: input.now, revokeReason: input.reason, accountId: input.accountId },
    requestId: input.requestId,
    ipHash: input.ipHash,
    createdAt: input.now,
    metadata: { causedByOperationId: input.operationId },
    rowSource: {
      sql: `FROM session WHERE account_id = ? AND revoked_at IS NULL${input.excludeSessionId === undefined ? '' : ' AND id <> ?'}`,
      params: [
        input.accountId,
        ...(input.excludeSessionId === undefined ? [] : [input.excludeSessionId]),
      ],
    },
  });
}
