export type PaymentSourceAuditRow = {
  id: number;
  account_id: number | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  before_json: string | null;
  after_json: string | null;
  request_id: string;
};

export class PaymentUndoRepository {
  constructor(private readonly db: D1Database) {}

  source(id: number) {
    return this.db
      .prepare(
        'SELECT id,account_id,action,entity_type,entity_id,before_json,after_json,request_id FROM audit_log WHERE id=?',
      )
      .bind(id)
      .first<PaymentSourceAuditRow>();
  }

  async processed(ids: number[]) {
    if (!ids.length) return new Map<number, number>();
    const rows = await this.db
      .prepare(
        `SELECT source.id AS source_id, MIN(undo.id) AS id
      FROM audit_log source JOIN audit_log undo ON undo.entity_type='payment_receipt'
        AND undo.entity_id=source.entity_id AND undo.action='payment_receipt.void' AND undo.id>source.id
      WHERE source.action='payment_receipt.create' AND source.entity_type='payment_receipt'
        AND source.id IN (SELECT value FROM json_each(?)) GROUP BY source.id`,
      )
      .bind(JSON.stringify(ids))
      .all<{ source_id: number; id: number }>();
    return new Map(rows.results.map((row) => [row.source_id, row.id]));
  }

  byKey(key: string) {
    return this.db
      .prepare(
        `SELECT id,entity_id,after_json FROM audit_log
      WHERE action='payment_receipt.void' AND entity_type='payment_receipt' AND json_valid(after_json)
        AND json_extract(after_json,'$._audit.schemaVersion')=1
        AND json_extract(after_json,'$._audit.idempotency.scope')='payment_receipt.void'
        AND json_extract(after_json,'$._audit.idempotency.key')=?`,
      )
      .bind(key)
      .first<{ id: number; entity_id: number; after_json: string }>();
  }
}
