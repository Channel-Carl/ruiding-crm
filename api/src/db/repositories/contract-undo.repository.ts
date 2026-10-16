import { CONTRACT_UNDO_BOUNDARY_KEY } from '../transaction/contract-undo-boundary';
import { auditObjectSql, guardedAuditStatement } from '../transaction/audit-and-settings';
import type { ServiceBase } from '../../modules/contract/contract.service';
import type { ContractUndoRequest } from '@ruiding/shared';

export type CompletionAuditRow = {
  id: number;
  account_id: number | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  before_json: string | null;
  after_json: string | null;
  request_id: string;
};
const UNDO_ROWS = `action='contract.undo_complete' AND entity_type='contract'
  AND json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1`;
// A status transition after the selected source ends that cycle. Ordinary edits/archive+restore
// may increase versions without ending the cycle. Current writes have no completed-only consumers.
const LATER_TRANSITION = `SELECT id FROM audit_log WHERE entity_type='contract' AND entity_id=? AND id>?
  AND (action IN ('contract.complete','contract.complete_override','contract.undo_complete') OR
    (json_extract(before_json,'$.status') IS NOT NULL AND json_extract(after_json,'$.status') IS NOT NULL
      AND json_extract(before_json,'$.status')<>json_extract(after_json,'$.status')))`;

export class ContractUndoRepository {
  constructor(private readonly db: D1Database) {}

  source(id: number) {
    return this.db
      .prepare(
        'SELECT id,account_id,action,entity_type,entity_id,before_json,after_json,request_id FROM audit_log WHERE id=?',
      )
      .bind(id)
      .first<CompletionAuditRow>();
  }
  boundary() {
    return this.db
      .prepare('SELECT value_json FROM system_setting WHERE key=?')
      .bind(CONTRACT_UNDO_BOUNDARY_KEY)
      .first<{ value_json: string }>();
  }
  async processed(ids: number[]) {
    if (!ids.length) return new Map<number, number>();
    const rows = await this.db
      .prepare(
        `SELECT id,json_extract(after_json,'$._audit.sourceAuditLogId') AS source_id
      FROM audit_log WHERE ${UNDO_ROWS} AND json_extract(after_json,'$._audit.sourceAuditLogId') IN (SELECT value FROM json_each(?))`,
      )
      .bind(JSON.stringify(ids))
      .all<{ id: number; source_id: number }>();
    return new Map(rows.results.map((row) => [row.source_id, row.id]));
  }
  byKey(key: string) {
    return this.db
      .prepare(
        `SELECT id,after_json FROM audit_log WHERE ${UNDO_ROWS}
      AND json_extract(after_json,'$._audit.idempotency.key')=?`,
      )
      .bind(key)
      .first<{ id: number; after_json: string }>();
  }
  laterTransition(contractId: number, sourceId: number) {
    return this.db
      .prepare(`${LATER_TRANSITION} ORDER BY id LIMIT 1`)
      .bind(contractId, sourceId)
      .first<{ id: number }>();
  }

  statements(
    input: ServiceBase &
      ContractUndoRequest & {
        source: CompletionAuditRow;
        sourceOperationId: string;
        boundaryJson: string;
        inputDigest: string;
      },
  ) {
    const id = input.source.entity_id!;
    const update = this.db
      .prepare(
        `UPDATE contract SET status='performing',updated_at=?,row_version=row_version+1
      WHERE id=? AND row_version=? AND status='completed' AND archived_at IS NULL
      AND EXISTS(SELECT 1 FROM account WHERE id=? AND is_admin=1 AND is_active=1)
      AND EXISTS(SELECT 1 FROM system_setting WHERE key=? AND value_json=? AND contract.id>json_extract(value_json,'$.maxContractId'))
      AND EXISTS(SELECT 1 FROM audit_log WHERE id=? AND action=? AND entity_type='contract' AND entity_id=contract.id AND before_json=? AND after_json=?)
      AND NOT EXISTS(${LATER_TRANSITION})
      AND NOT EXISTS(SELECT 1 FROM audit_log WHERE ${UNDO_ROWS} AND
        (json_extract(after_json,'$._audit.sourceAuditLogId')=? OR json_extract(after_json,'$._audit.idempotency.key')=?))`,
      )
      .bind(
        input.now,
        id,
        input.rowVersion,
        input.actor.id,
        CONTRACT_UNDO_BOUNDARY_KEY,
        input.boundaryJson,
        input.source.id,
        input.source.action,
        input.source.before_json,
        input.source.after_json,
        id,
        input.source.id,
        input.source.id,
        input.idempotencyKey,
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'contract.undo_complete',
      entityType: 'contract',
      entityId: id,
      before: auditObjectSql({
        id: { sql: 'c.id' },
        contractNo: { sql: 'c.contract_no' },
        title: { sql: 'c.title' },
        status: { sql: "'completed'" },
        rowVersion: { sql: 'c.row_version-1' },
        completionNote: { sql: 'c.completion_note' },
      }),
      after: auditObjectSql({
        id: { sql: 'c.id' },
        contractNo: { sql: 'c.contract_no' },
        title: { sql: 'c.title' },
        status: { sql: 'c.status' },
        rowVersion: { sql: 'c.row_version' },
        completionNote: { sql: 'c.completion_note' },
      }),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: {
        sourceAuditLogId: input.source.id,
        sourceOperationId: input.sourceOperationId,
        sourceAction: input.source.action,
        idempotency: {
          key: input.idempotencyKey,
          scope: 'contract.undo_complete',
          inputDigest: input.inputDigest,
        },
      },
      guards: [],
      requireCondition: { sql: 'changes()=1', params: [] },
      rowSource: { sql: 'FROM (SELECT 1) seed LEFT JOIN contract c ON c.id=?', params: [id] },
    });
    return [update, this.db.prepare(audit.sql).bind(...audit.params)];
  }
}
