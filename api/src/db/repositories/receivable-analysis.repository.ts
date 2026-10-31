import {
  EFFECTIVE_RECEIPT_WHERE_CLAUSE,
  EFFECTIVE_RECEIPTS_BY_CONTRACT_SQL,
} from '../../lib/payment-sql';
import type { InstallmentRow } from './payment.repository';

// Only actual receipt confirmations from effective deliveries count; shipment dates are not receipts.
const RECEIPT_DATES = `(SELECT d.contract_id, MIN(dr.receipt_date) AS receipt_date
  FROM delivery_order d JOIN delivery_receipt dr ON dr.delivery_order_id=d.id
  WHERE d.archived_at IS NULL AND d.status IN ('shipped','delivered') GROUP BY d.contract_id)`;

export class ReceivableAnalysisRepository {
  constructor(private readonly db: D1Database) {}

  async facts(ids: number[]) {
    if (!ids.length) return { installments: [], deliveries: [] };
    const placeholders = ids.map(() => '?').join(',');
    const [installments, deliveries] = await Promise.all([
      this.db
        .prepare(
          `SELECT i.*, COALESCE((SELECT SUM(r.amount_cents) FROM payment_receipt r
        WHERE r.payment_installment_id=i.id AND ${EFFECTIVE_RECEIPT_WHERE_CLAUSE}),0) AS received
        FROM payment_installment i WHERE i.contract_id IN (${placeholders}) AND i.cancelled_at IS NULL
        ORDER BY i.seq_no`,
        )
        .bind(...ids)
        .all<InstallmentRow & { received: number }>(),
      this.db
        .prepare(`SELECT * FROM ${RECEIPT_DATES} WHERE contract_id IN (${placeholders})`)
        .bind(...ids)
        .all<{ contract_id: number; receipt_date: string }>(),
    ]);
    return { installments: installments.results, deliveries: deliveries.results };
  }

  async buyerExposure() {
    // Ambiguous multi-buyer contracts are excluded rather than duplicating or apportioning money.
    const rows = await this.db
      .prepare(
        `SELECT p.organization_unit_id AS buyerId,
      MAX(p.name_snapshot) AS buyerName,
      SUM(MAX(0,c.amount_cents-COALESCE(r.received_cents,0))) AS outstandingCents
      FROM contract c JOIN ${RECEIPT_DATES} d ON d.contract_id=c.id
      JOIN contract_party p ON p.contract_id=c.id AND p.role='buyer'
      LEFT JOIN ${EFFECTIVE_RECEIPTS_BY_CONTRACT_SQL} r ON r.contract_id=c.id
      WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
        AND c.amount_cents>COALESCE(r.received_cents,0)
        AND (SELECT COUNT(*) FROM contract_party bp WHERE bp.contract_id=c.id AND bp.role='buyer')=1
      GROUP BY p.organization_unit_id ORDER BY outstandingCents DESC, buyerId LIMIT 5`,
      )
      .all<{ buyerId: number; buyerName: string; outstandingCents: number }>();
    return rows.results;
  }
}
