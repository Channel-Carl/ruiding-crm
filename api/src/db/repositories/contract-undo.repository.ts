import { CONTRACT_UNDO_BOUNDARY_KEY } from '../transaction/contract-undo-boundary';
import { guardedAuditStatement } from '../transaction/audit-and-settings';
import {
  contractStoredSnapshot,
  type ServiceBase,
  type toPublicContract,
} from '../../modules/contract/contract.service';
import type { ContractUndoRequest, ContractUndoTargetStatus } from '@ruiding/shared';
import type { UndoPredicate } from '../../modules/contract/contract-undo-effects';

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
const UNDO_ACTIONS =
  "'contract.undo_complete','contract.undo_start_performance','contract.undo_cancel','contract.undo_sign'";
const UNDO_ROWS = `action IN (${UNDO_ACTIONS}) AND entity_type='contract'
  AND json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1`;
// A status transition after the selected source ends that cycle. Ordinary edits/archive+restore
// may increase versions without ending the cycle. Current writes have no completed-only consumers.
const LATER_TRANSITION = `SELECT id FROM audit_log WHERE entity_type='contract' AND entity_id=? AND id>?
  AND action NOT IN (${UNDO_ACTIONS})
  AND NOT EXISTS(SELECT 1 FROM audit_log u WHERE u.entity_type='contract' AND u.action IN (${UNDO_ACTIONS})
    AND u.id>audit_log.id AND json_valid(u.after_json)
    AND json_extract(u.after_json,'$._audit.schemaVersion')=1
    AND json_extract(u.after_json,'$._audit.sourceAuditLogId')=audit_log.id
    AND json_extract(u.after_json,'$._audit.sourceAction')=audit_log.action
    AND json_extract(u.after_json,'$._audit.sourceOperationId')=json_extract(audit_log.after_json,'$._audit.operationId')
    AND json_extract(u.before_json,'$.status')=json_extract(audit_log.after_json,'$.status')
    AND json_extract(u.after_json,'$.status')=json_extract(audit_log.before_json,'$.status'))
  AND (action IN ('contract.complete','contract.complete_override') OR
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
        targetStatus: ContractUndoTargetStatus;
        undoAction: string;
        undoOperationId: string;
        beforeContract: ReturnType<typeof toPublicContract>;
        restoredFields: {
          signDate: string | null;
          effectiveDate: string | null;
          cancelledReason: string | null;
        };
        predicates: UndoPredicate[];
      },
  ) {
    const id = input.source.entity_id!;
    const fromStatus = input.beforeContract.status;
    const signing = input.undoAction === 'contract.undo_sign';
    const cancelling = input.undoAction === 'contract.undo_cancel';
    // A multi-device signing can exceed D1's 100 bound variables. One JSON argument keeps the
    // exact domain predicates in the same consuming UPDATE without splitting the transaction.
    const predicateParams: unknown[] = [];
    const predicateSql = input.predicates.map((p) => {
      let localIndex = 0;
      return p.sql.replace(/\?/g, () => {
        const index = predicateParams.length;
        predicateParams.push(p.params[localIndex++]);
        return `json_extract((SELECT args FROM undo_checks),'$[${index}]')`;
      });
    });
    const update = this.db
      .prepare(
        `WITH undo_checks AS (SELECT ? AS args)
      UPDATE contract SET status=?,updated_at=?,row_version=row_version+1
      ${signing ? ',sign_date=?,effective_date=?' : ''}${cancelling ? ',cancelled_reason=?' : ''}
      WHERE id=? AND row_version=? AND status=? AND archived_at IS NULL
      AND EXISTS(SELECT 1 FROM account WHERE id=? AND is_admin=1 AND is_active=1)
      AND EXISTS(SELECT 1 FROM system_setting WHERE key=? AND value_json=? AND contract.id>json_extract(value_json,'$.maxContractId'))
      AND EXISTS(SELECT 1 FROM audit_log WHERE id=? AND action=? AND entity_type='contract' AND entity_id=contract.id AND before_json=? AND after_json=? AND request_id=? AND account_id=?)
      AND NOT EXISTS(${LATER_TRANSITION})
      AND NOT EXISTS(SELECT 1 FROM audit_log WHERE ${UNDO_ROWS} AND
        (json_extract(after_json,'$._audit.sourceAuditLogId')=? OR json_extract(after_json,'$._audit.idempotency.key')=?))
      ${predicateSql.map((sql) => `AND NOT (${sql})`).join('\n')}`,
      )
      .bind(
        JSON.stringify(predicateParams),
        input.targetStatus,
        input.now,
        ...(signing ? [input.restoredFields.signDate, input.restoredFields.effectiveDate] : []),
        ...(cancelling ? [input.restoredFields.cancelledReason] : []),
        id,
        input.rowVersion,
        fromStatus,
        input.actor.id,
        CONTRACT_UNDO_BOUNDARY_KEY,
        input.boundaryJson,
        input.source.id,
        input.source.action,
        input.source.before_json,
        input.source.after_json,
        input.source.request_id,
        input.source.account_id,
        id,
        input.source.id,
        input.source.id,
        input.idempotencyKey,
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: input.undoAction,
      entityType: 'contract',
      entityId: id,
      before: input.beforeContract,
      after: contractStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: {
        operationId: input.undoOperationId,
        sourceAuditLogId: input.source.id,
        sourceOperationId: input.sourceOperationId,
        sourceAction: input.source.action,
        idempotency: {
          key: input.idempotencyKey,
          scope: input.undoAction,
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
