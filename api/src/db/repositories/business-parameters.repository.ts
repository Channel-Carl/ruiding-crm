import { businessParameterDefinitions, type BusinessParameterSnapshot } from '@ruiding/shared';
import { auditStatement } from '../transaction/audit-and-settings';
import { runGuardedBatch } from '../transaction/guarded-batch';

// Include the append-only audit generation so A -> B -> A cannot revive a stale form.
const rowTokenSql = (alias: string) => `json_array(${alias}.value_json,${alias}.updated_at,
  COALESCE((SELECT MAX(a.id) FROM audit_log a,json_each(a.after_json,'$.entries') entry
    WHERE a.action='business_parameters.update' AND json_extract(entry.value,'$.key')=${alias}.key),0))`;

export function businessParameterGuardStatement(
  db: D1Database,
  snapshot: Pick<BusinessParameterSnapshot, 'tokens'>,
  keys: readonly string[] = Object.keys(snapshot.tokens),
): D1PreparedStatement {
  const expected = Object.fromEntries(keys.map((key) => [key, snapshot.tokens[key]]));
  // json_each keeps the bound-parameter count constant even for the full field catalogue.
  // Success inserts zero rows. A changed value (including absent -> present) violates the
  // existing audit action NOT NULL constraint, rolling back the caller's entire D1 batch.
  return db
    .prepare(
      `INSERT INTO audit_log(action,entity_type,request_id,created_at)
    SELECT NULL,'system_setting','parameter-guard','parameter-guard'
    WHERE EXISTS(SELECT 1 FROM json_each(?) expected
      WHERE (SELECT ${rowTokenSql('s')} FROM system_setting s WHERE s.key=expected.key) IS NOT expected.value)`,
    )
    .bind(JSON.stringify(expected));
}
export class BusinessParametersRepository {
  constructor(private readonly db: D1Database) {}
  async rows() {
    const keys = businessParameterDefinitions.map((d) => d.key);
    return (
      await this.db
        .prepare(
          `SELECT s.key,s.value_json,s.updated_by_account_id,s.updated_at,${rowTokenSql('s')} AS token FROM system_setting s WHERE s.key IN(SELECT value FROM json_each(?))`,
        )
        .bind(JSON.stringify(keys))
        .all<{
          key: string;
          value_json: string;
          updated_by_account_id: number;
          updated_at: string;
          token: string;
        }>()
    ).results;
  }
  replay(requestId: string) {
    return this.db
      .prepare(
        `SELECT account_id,after_json FROM audit_log WHERE action='business_parameters.update' AND request_id=? ORDER BY id DESC LIMIT 1`,
      )
      .bind(requestId)
      .first<{ account_id: number; after_json: string }>();
  }
  async save(input: {
    accountId: number;
    now: string;
    requestId: string;
    ipHash: string | null;
    reason: string;
    changes: Record<string, unknown>;
    tokens: Record<string, string | null>;
    before: Record<string, unknown>;
    digest: string;
    group: string;
  }) {
    const guard = businessParameterGuardStatement(this.db, { tokens: input.tokens });
    const statements = [guard];
    if (input.changes['inventory.product_safety_stock']) {
      const ids = Object.keys(input.changes['inventory.product_safety_stock'] as object).map(
        Number,
      );
      statements.push(
        this.db
          .prepare(
            `INSERT INTO audit_log(action,entity_type,request_id,created_at)
        SELECT NULL,'system_setting',?,? WHERE EXISTS(SELECT 1 FROM json_each(?) expected
          WHERE NOT EXISTS(SELECT 1 FROM product WHERE id=expected.value AND is_active=1 AND inventory_mode IN ('serial','batch')))`,
          )
          .bind(input.requestId, input.now, JSON.stringify(ids)),
      );
    }

    for (const [key, value] of Object.entries(input.changes)) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO system_setting(key,value_json,description,updated_by_account_id,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_by_account_id=excluded.updated_by_account_id,updated_at=excluded.updated_at`,
          )
          .bind(
            key,
            JSON.stringify(value),
            businessParameterDefinitions.find((d) => d.key === key)!.label,
            input.accountId,
            input.now,
          ),
      );
    }
    const audit = auditStatement({
      accountId: input.accountId,
      action: 'business_parameters.update',
      entityType: 'system_setting',
      entityId: null,
      before: { entries: Object.entries(input.before).map(([key, value]) => ({ key, value })) },
      after: {
        entries: Object.entries(input.changes).map(([key, value]) => ({ key, value })),
        group: input.group,
        inputDigest: input.digest,
      },
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    statements.push(this.db.prepare(audit.sql).bind(...audit.params));
    // Reject retries racing the initial read as part of the same transaction.
    statements.unshift(
      this.db
        .prepare(
          `INSERT INTO audit_log(action,entity_type,request_id,created_at) SELECT NULL,'system_setting',?,? WHERE EXISTS(SELECT 1 FROM audit_log WHERE action='business_parameters.update' AND request_id=?)`,
        )
        .bind(input.requestId, input.now, input.requestId),
    );
    // An administrator may be disabled/demoted while editing the form.
    statements.unshift(
      this.db
        .prepare(
          `INSERT INTO audit_log(action,entity_type,request_id,created_at) SELECT NULL,'system_setting',?,? WHERE NOT EXISTS(SELECT 1 FROM account WHERE id=? AND is_admin=1 AND is_active=1)`,
        )
        .bind(input.requestId, input.now, input.accountId),
    );
    await runGuardedBatch(this.db, statements, '业务参数已变化或权限已失效，请刷新后重试');
  }
}
