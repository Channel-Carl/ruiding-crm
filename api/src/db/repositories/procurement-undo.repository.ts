import type { GoodsReceiptUndoReceipt } from '@ruiding/shared';

export type GoodsReceiptSourceAuditRow = {
  id: number;
  account_id: number | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  before_json: string | null;
  after_json: string | null;
  request_id: string;
};

const CONFIRM_ACTION = 'goods_receipt.confirm';
const UNDO_ACTION = 'goods_receipt.reverse';

export class GoodsReceiptUndoRepository {
  constructor(private readonly db: D1Database) {}

  source(id: number) {
    return this.db
      .prepare(
        'SELECT id,account_id,action,entity_type,entity_id,before_json,after_json,request_id FROM audit_log WHERE id=?',
      )
      .bind(id)
      .first<GoodsReceiptSourceAuditRow>();
  }

  receipt(id: number) {
    return this.db
      .prepare(
        `SELECT gr.id, gr.receipt_no, gr.purchase_order_id, po.order_no,
                gr.status, gr.receipt_date, gr.row_version
         FROM goods_receipt gr LEFT JOIN purchase_order po ON po.id = gr.purchase_order_id
         WHERE gr.id = ?`,
      )
      .bind(id)
      .first<{
        id: number;
        receipt_no: string;
        purchase_order_id: number;
        order_no: string | null;
        status: string;
        receipt_date: string;
        row_version: number;
      }>()
      .then((row) =>
        row
          ? ({
              id: row.id,
              receiptNo: row.receipt_no,
              purchaseOrderId: row.purchase_order_id,
              purchaseOrderNo: row.order_no,
              status: row.status,
              receiptDate: row.receipt_date,
              rowVersion: row.row_version,
            } satisfies GoodsReceiptUndoReceipt)
          : null,
      );
  }

  async processed(ids: number[]) {
    if (!ids.length) return new Map<number, number>();
    const rows = await this.db
      .prepare(
        `SELECT source.id AS source_id, MIN(undo.id) AS id
         FROM audit_log source JOIN audit_log undo ON undo.entity_type = 'goods_receipt'
           AND undo.entity_id = source.entity_id AND undo.action = ? AND undo.id > source.id
         WHERE source.action = ? AND source.entity_type = 'goods_receipt'
           AND source.id IN (SELECT value FROM json_each(?)) GROUP BY source.id`,
      )
      .bind(UNDO_ACTION, CONFIRM_ACTION, JSON.stringify(ids))
      .all<{ source_id: number; id: number }>();
    return new Map(rows.results.map((row) => [row.source_id, row.id]));
  }

  byKey(key: string) {
    return this.db
      .prepare(
        `SELECT id,entity_id,after_json FROM audit_log
         WHERE action = ? AND entity_type = 'goods_receipt' AND json_valid(after_json)
           AND json_extract(after_json,'$._audit.schemaVersion') = 1
           AND json_extract(after_json,'$._audit.idempotency.scope') = ?
           AND json_extract(after_json,'$._audit.idempotency.key') = ?`,
      )
      .bind(UNDO_ACTION, UNDO_ACTION, key)
      .first<{ id: number; entity_id: number; after_json: string }>();
  }
}
