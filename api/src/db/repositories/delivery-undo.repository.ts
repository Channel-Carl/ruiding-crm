import type { DeliveryUndoDelivery } from '@ruiding/shared';

export type DeliverySourceAuditRow = {
  id: number;
  account_id: number | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  before_json: string | null;
  after_json: string | null;
  request_id: string;
};

const UNDO_ACTION = 'delivery_order.reversed';

export class DeliveryUndoRepository {
  constructor(private readonly db: D1Database) {}

  source(id: number) {
    return this.db
      .prepare(
        'SELECT id,account_id,action,entity_type,entity_id,before_json,after_json,request_id FROM audit_log WHERE id=?',
      )
      .bind(id)
      .first<DeliverySourceAuditRow>();
  }

  delivery(id: number) {
    return this.db
      .prepare(
        `SELECT do.id, do.delivery_no, do.contract_id, c.contract_no, c.title AS contract_title,
                do.status, do.shipped_date, do.row_version
         FROM delivery_order do LEFT JOIN contract c ON c.id = do.contract_id
         WHERE do.id = ?`,
      )
      .bind(id)
      .first<{
        id: number;
        delivery_no: string;
        contract_id: number;
        contract_no: string | null;
        contract_title: string | null;
        status: string;
        shipped_date: string | null;
        row_version: number;
      }>()
      .then((row) =>
        row
          ? ({
              id: row.id,
              deliveryNo: row.delivery_no,
              contractId: row.contract_id,
              contractNo: row.contract_no,
              contractTitle: row.contract_title,
              status: row.status,
              shippedDate: row.shipped_date,
              rowVersion: row.row_version,
            } satisfies DeliveryUndoDelivery)
          : null,
      );
  }

  async processed(ids: number[]) {
    if (!ids.length) return new Map<number, number>();
    const rows = await this.db
      .prepare(
        `SELECT source.id AS source_id, MIN(undo.id) AS id
         FROM audit_log source JOIN audit_log undo ON undo.entity_type = 'delivery_order'
           AND undo.entity_id = source.entity_id AND undo.action = ? AND undo.id > source.id
         WHERE source.action = 'delivery_order.created' AND source.entity_type = 'delivery_order'
           AND source.id IN (SELECT value FROM json_each(?)) GROUP BY source.id`,
      )
      .bind(UNDO_ACTION, JSON.stringify(ids))
      .all<{ source_id: number; id: number }>();
    return new Map(rows.results.map((row) => [row.source_id, row.id]));
  }

  byKey(key: string) {
    return this.db
      .prepare(
        `SELECT id,entity_id,after_json FROM audit_log
         WHERE action = ? AND entity_type = 'delivery_order' AND json_valid(after_json)
           AND json_extract(after_json,'$._audit.schemaVersion') = 1
           AND json_extract(after_json,'$._audit.idempotency.scope') = ?
           AND json_extract(after_json,'$._audit.idempotency.key') = ?`,
      )
      .bind(UNDO_ACTION, UNDO_ACTION, key)
      .first<{ id: number; entity_id: number; after_json: string }>();
  }
}
