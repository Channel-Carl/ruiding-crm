import { auditObjectSql, auditStatement, type AuditSource } from './audit-and-settings';

export const CONTRACT_UNDO_BOUNDARY_KEY = 'contract.undo_complete_boundary';

/** New empty installations initialize alongside their first administrator. Existing ones use 0034. */
export function contractUndoBoundaryStatements(db: D1Database, source: AuditSource) {
  const insert = db
    .prepare(
      `INSERT INTO system_setting(key,value_json,description,updated_by_account_id,updated_at)
    SELECT ?,json_object('maxContractId',MAX(COALESCE((SELECT MAX(id) FROM contract),0),COALESCE((SELECT seq FROM sqlite_sequence WHERE name='contract'),0)),
      'enabledAt',?,'initializedBy','setup.admin'), '合同撤销完成固定边界', a.id, ?
    FROM account a WHERE a.is_admin=1 AND a.is_active=1
      AND NOT EXISTS(SELECT 1 FROM system_setting WHERE key=?) ORDER BY a.id LIMIT 1`,
    )
    .bind(
      CONTRACT_UNDO_BOUNDARY_KEY,
      source.createdAt,
      source.createdAt,
      CONTRACT_UNDO_BOUNDARY_KEY,
    );
  const audit = auditStatement({
    ...source,
    action: 'contract.undo_boundary.initialize',
    entityType: 'system_setting',
    entityId: null,
    after: auditObjectSql({ key: { sql: 's.key' }, boundary: { sql: 'json(s.value_json)' } }),
    rowSource: {
      sql: 'FROM system_setting s WHERE s.key=? AND changes()=1',
      params: [CONTRACT_UNDO_BOUNDARY_KEY],
    },
  });
  return [insert, db.prepare(audit.sql).bind(...audit.params)];
}
