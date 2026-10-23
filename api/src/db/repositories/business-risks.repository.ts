import { calculateBatchAvailable, isBatchSellable, isItemSellable } from '@ruiding/shared';

export type RiskFact = {
  id: number;
  label: string;
  date: string | null;
  detail: string;
  quantity?: number;
};
/** Queries expose only factual dates/quantities. Classification belongs to the service. */
export class BusinessRisksRepository {
  constructor(private readonly db: D1Database) {}
  async facts(kind: string): Promise<RiskFact[]> {
    const sql: Record<string, string> = {
      contact_stale: `SELECT id, name AS label, last_contact_at AS date, '最后联系日期；从未联系单列' AS detail FROM contact WHERE archived_at IS NULL`,
      opportunity_next_action: `SELECT id,title AS label,next_action_due_date AS date,'下一步行动到期日' AS detail FROM opportunity WHERE archived_at IS NULL AND status='open'`,
      opportunity_close: `SELECT id,title AS label,expected_close_date AS date,'预计成交日期' AS detail FROM opportunity WHERE archived_at IS NULL AND status='open'`,
      purchase_arrival: `SELECT po.id,po.order_no AS label,CASE WHEN COUNT(COALESCE(pi.expected_date,po.expected_delivery_date))=COUNT(*) THEN MIN(COALESCE(pi.expected_date,po.expected_delivery_date)) END AS date,'未收明细的最早预计到货日；任一明细日期缺失则单列待核对' AS detail FROM purchase_order po JOIN purchase_order_item pi ON pi.purchase_order_id=po.id WHERE po.archived_at IS NULL AND po.status='ordered' AND pi.ordered_quantity-pi.cancelled_quantity > COALESCE((SELECT SUM(gri.quantity) FROM goods_receipt_item gri JOIN goods_receipt gr ON gr.id=gri.goods_receipt_id WHERE gri.purchase_order_item_id=pi.id AND gr.status='confirmed'),0) GROUP BY po.id,po.order_no`,
      delivery_backlog: `SELECT c.id,c.contract_no AS label,c.sign_date AS date,'签约后仍有未交付数量，不代表承诺延期' AS detail FROM contract c WHERE c.archived_at IS NULL AND c.status IN ('signed','performing') AND EXISTS(SELECT 1 FROM contract_item ci WHERE ci.contract_id=c.id AND ci.quantity>COALESCE((SELECT SUM(di.quantity) FROM delivery_item di JOIN delivery_order d ON d.id=di.delivery_order_id WHERE di.contract_item_id=ci.id AND d.archived_at IS NULL AND d.status IN ('shipped','delivered')),0))`,
      delivery_unsigned: `SELECT d.id,d.delivery_no AS label,d.shipped_date AS date,'发货后仍有未签收数量' AS detail FROM delivery_order d WHERE d.archived_at IS NULL AND d.status IN ('shipped','delivered') AND EXISTS(SELECT 1 FROM delivery_item di WHERE di.delivery_order_id=d.id AND di.quantity>COALESCE((SELECT SUM(dri.received_quantity) FROM delivery_receipt_item dri WHERE dri.delivery_item_id=di.id),0))`,
      service_unhandled: `SELECT sc.id,sc.case_no AS label,sc.reported_at AS date,'报告后尚无有效处理动作（不使用修改时间代替响应）' AS detail FROM service_case sc WHERE sc.archived_at IS NULL AND sc.status NOT IN ('resolved','closed','cancelled') AND NOT EXISTS(SELECT 1 FROM service_action sa WHERE sa.service_case_id=sc.id AND sa.voided_at IS NULL AND sa.action_type<>'note')`,
      service_resolution: `SELECT id,case_no AS label,reported_at AS date,'报告后尚未解决' AS detail FROM service_case WHERE archived_at IS NULL AND status NOT IN ('resolved','closed','cancelled')`,
      contract_large: `SELECT id,contract_no AS label,sign_date AS date,'合同金额（分）' AS detail,amount_cents AS quantity FROM contract WHERE archived_at IS NULL AND status IN ('signed','performing','completed')`,
      payment_due: `SELECT i.id,c.contract_no AS label,i.due_date AS date,'有效回款计划尚未收足' AS detail FROM payment_installment i JOIN contract c ON c.id=i.contract_id WHERE i.cancelled_at IS NULL AND c.archived_at IS NULL AND c.status IN ('signed','performing','completed') AND i.amount_cents > COALESCE((SELECT SUM(r.amount_cents) FROM payment_receipt r WHERE r.payment_installment_id=i.id AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL AND NOT EXISTS(SELECT 1 FROM payment_receipt rev WHERE rev.reversal_of_receipt_id=r.id AND rev.voided_at IS NULL)),0)`,
    };
    const query = sql[kind];
    if (!query) throw new Error('Unsupported business risk kind');
    return (await this.db.prepare(query).all<RiskFact>()).results;
  }
  async stock() {
    const products = (
      await this.db
        .prepare(
          `SELECT id,name,unit FROM product WHERE is_active=1 AND inventory_mode IN ('serial','batch')`,
        )
        .all<{ id: number; name: string; unit: string }>()
    ).results;
    const batches = (
      await this.db
        .prepare(
          `SELECT b.*,p.name AS label,(SELECT MAX(m.created_at) FROM inventory_movement m WHERE m.inventory_batch_id=b.id) AS last_move FROM inventory_batch b JOIN product p ON p.id=b.product_id WHERE b.on_hand_quantity>0 AND p.is_active=1`,
        )
        .all<Record<string, unknown>>()
    ).results;
    const items = (
      await this.db
        .prepare(
          `SELECT i.*,p.name AS label,(SELECT MAX(m.created_at) FROM inventory_movement m WHERE m.inventory_item_id=i.id) AS last_move,EXISTS(SELECT 1 FROM supply_allocation sa WHERE sa.inventory_item_id=i.id AND sa.status='active' AND sa.allocation_source_type='on_hand_item') AS allocated FROM inventory_item i JOIN product p ON p.id=i.product_id WHERE i.archived_at IS NULL AND i.custody_status='company' AND p.is_active=1`,
        )
        .all<Record<string, unknown>>()
    ).results;
    const available = new Map<number, number>(products.map((p) => [p.id, 0]));
    for (const b of batches)
      if (
        isBatchSellable({
          ownership: String(b.ownership),
          custodyStatus: String(b.custody_status),
          intendedUse: String(b.intended_use),
          qualityStatus: String(b.quality_status),
        })
      )
        available.set(
          Number(b.product_id),
          (available.get(Number(b.product_id)) ?? 0) +
            calculateBatchAvailable(Number(b.on_hand_quantity), Number(b.allocated_quantity)),
        );
    for (const i of items)
      if (
        isItemSellable({
          ownership: String(i.ownership),
          custodyStatus: String(i.custody_status),
          intendedUse: String(i.intended_use),
          qualityStatus: String(i.quality_status),
          isAllocated: i.allocated === 1,
          archivedAt: null,
        })
      )
        available.set(Number(i.product_id), (available.get(Number(i.product_id)) ?? 0) + 1);
    return {
      products,
      batches: batches.filter((b) => b.ownership === 'company' && b.custody_status === 'company'),
      items: items.filter((i) => i.ownership === 'company'),
      available,
    };
  }
}
