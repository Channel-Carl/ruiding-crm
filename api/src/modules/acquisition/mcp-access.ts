import type { AppEnv } from '../../env';
import { randomToken, sha256Hex } from '../../lib/crypto';
import { guardedAuditStatement, type AuditSource } from '../../db/transaction/audit-and-settings';
import { runGuardedBatch } from '../../db/transaction/guarded-batch';

export const ACQUISITION_MCP_PREFIX = 'rd_acqmcp_';
// The existing session columns require dates. Keep their checks and use a
// reserved end date for new MCP credentials only.
const MCP_NO_EXPIRY = '9999-12-31T23:59:59.999Z';

export function acquisitionMcpPathAllowed(method: string, path: string) {
  return (
    (method === 'POST' &&
      (path === '/api/v1/acquisition/uploads' || path === '/api/v1/acquisition/uploads/check')) ||
    (method === 'GET' &&
      (path === '/api/v1/acquisition/research-pack' ||
        path === '/api/v1/acquisition/inventory-focus' ||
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
  const audit = guardedAuditStatement({
    ...source,
    action: 'acquisition.mcp.authorize',
    entityType: 'account',
    entityId: account.id,
    after: { scope: 'acquisition.upload,receipt,research-pack,inventory-focus', expiresAt: null },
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
    ).bind(account.id, tokenHash, MCP_NO_EXPIRY, MCP_NO_EXPIRY, source.createdAt, source.createdAt),
  ]);
  return { token, accountId: account.id };
}
