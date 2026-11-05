import type { AppEnv } from '../../env';
import { randomToken, sha256Hex } from '../../lib/crypto';
import { addUtcDays, SESSION_TTL_DAYS } from '../../lib/constants';
import { guardedAuditStatement, type AuditSource } from '../../db/transaction/audit-and-settings';
import { runGuardedBatch } from '../../db/transaction/guarded-batch';

export const ACQUISITION_MCP_PREFIX = 'rd_acqmcp_';

export function acquisitionMcpPathAllowed(method: string, path: string) {
  return (
    (method === 'POST' && path === '/api/v1/acquisition/uploads') ||
    (method === 'GET' &&
      (path === '/api/v1/acquisition/research-pack' ||
        /^\/api\/v1\/acquisition\/uploads\/[0-9a-f-]{36}$/i.test(path)))
  );
}

export async function createAcquisitionMcpCredential(
  env: AppEnv,
  account: { id: number; rowVersion: number },
  source: AuditSource,
) {
  const token = ACQUISITION_MCP_PREFIX + randomToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = addUtcDays(source.createdAt, SESSION_TTL_DAYS);
  const audit = guardedAuditStatement({
    ...source,
    action: 'acquisition.mcp.authorize',
    entityType: 'account',
    entityId: account.id,
    after: { scope: 'acquisition.upload,receipt,research-pack', expiresAt },
    guards: [{ table: 'account', id: account.id, expectedRowVersion: account.rowVersion }],
    requireCondition: {
      sql: 'EXISTS(SELECT 1 FROM account WHERE id=? AND is_active=1 AND is_admin=1)',
      params: [account.id],
    },
  });
  await runGuardedBatch(env.DB, [
    env.DB.prepare(audit.sql).bind(...audit.params),
    env.DB.prepare(
      `INSERT INTO session(account_id,token_hash,expires_at,absolute_expires_at,created_at,last_seen_at)
      VALUES(?,?,?,?,?,?)`,
    ).bind(account.id, tokenHash, expiresAt, expiresAt, source.createdAt, source.createdAt),
  ]);
  return { token, expiresAt, accountId: account.id };
}
