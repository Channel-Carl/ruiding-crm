import { EFFECTIVE_DELIVERY_ORDER_WHERE } from '../../lib/delivery-sql';
import { CONTRACT_RECOGNITION_MONTH_SQL } from '../../lib/profit-math';

export interface ContractCostSource {
  phase: 'shipped' | 'allocated';
  source_id: number;
  quantity: number;
  contract_item_id: number | null;
  product_id: number | null;
  inventory_item_id: number | null;
  inventory_batch_id: number | null;
  inbound_cost_cents: number | null;
  receipt_item_id: number | null;
  purchase_order_id: number | null;
  purchase_order_item_id: number | null;
  /** 分配引用的实物已不在公司保管（已发货未核销等），不能再代表未发供应。 */
  stale_supply: number;
  mixed_receipts: number;
}

export class ContractMarginRepository {
  constructor(private readonly db: D1Database) {}

  /**
   * 出库流水保留每个实际批次，避免把旧发货行的首批次误当成整行来源；
   * 能被发货行唯一认领的流水直接归属到合同明细，跨批次发货的次级批次留给服务层按商品补足。
   */
  async sources(contractId: number): Promise<ContractCostSource[]> {
    const rows = await this.db
      .prepare(
        `
      WITH sources AS (
        SELECT 'shipped' AS phase, im.id AS source_id, im.quantity, im.inventory_item_id,
               im.inventory_batch_id, NULL AS purchase_order_item_id,
               (SELECT CASE WHEN COUNT(DISTINCT di.contract_item_id) = 1
                            THEN MIN(di.contract_item_id) ELSE NULL END
                FROM delivery_item di
                WHERE di.delivery_order_id = do.id
                  AND ((im.inventory_item_id IS NOT NULL AND di.inventory_item_id = im.inventory_item_id)
                    OR (im.inventory_item_id IS NULL AND im.inventory_batch_id IS NOT NULL
                        AND di.inventory_batch_id = im.inventory_batch_id))
                ) AS contract_item_id
        FROM inventory_movement im
        JOIN delivery_order do ON do.id = im.reference_id
        WHERE im.reference_type = 'delivery_order' AND im.movement_type = 'issue'
          AND do.contract_id = ? AND ${EFFECTIVE_DELIVERY_ORDER_WHERE}
        UNION ALL
        SELECT 'allocated', sa.id, sa.allocated_quantity, sa.inventory_item_id,
               sa.inventory_batch_id, sa.purchase_order_item_id, sa.contract_item_id
        FROM supply_allocation sa
        JOIN contract_item ci ON ci.id = sa.contract_item_id
        WHERE ci.contract_id = ? AND sa.status = 'active'
      )
      SELECT s.phase, s.source_id, s.quantity, s.contract_item_id, s.inventory_item_id, s.inventory_batch_id,
             COALESCE(ii.product_id, ib.product_id, poi.product_id) AS product_id,
             COALESCE(ii.inbound_cost_cents, ib.inbound_cost_cents) AS inbound_cost_cents,
             COALESCE(ii.receipt_item_id, ib.receipt_item_id) AS receipt_item_id,
             poi.id AS purchase_order_item_id, poi.purchase_order_id,
             CASE WHEN s.phase = 'allocated' AND (
               (s.inventory_item_id IS NOT NULL AND (ii.id IS NULL OR ii.custody_status <> 'company'
                 OR ii.ownership <> 'company' OR ii.archived_at IS NOT NULL))
               OR (s.inventory_batch_id IS NOT NULL AND (ib.id IS NULL OR ib.custody_status <> 'company'
                 OR ib.ownership <> 'company'))
             ) THEN 1 ELSE 0 END AS stale_supply,
             CASE WHEN ib.id IS NOT NULL AND EXISTS (
               SELECT 1 FROM inventory_movement receipts
               JOIN goods_receipt_item other_receipt
                 ON other_receipt.goods_receipt_id = receipts.reference_id
                AND (gri.id IS NULL OR receipts.reference_id <> gri.goods_receipt_id
                     OR other_receipt.id = gri.id)
               JOIN purchase_order_item other_item ON other_item.id = other_receipt.purchase_order_item_id
               WHERE receipts.inventory_batch_id = ib.id
                 AND receipts.reference_type = 'goods_receipt'
                 AND receipts.movement_type = 'receipt'
                 AND other_item.product_id = ib.product_id
                 AND (poi.id IS NULL OR other_item.id <> poi.id)
             ) THEN 1 ELSE 0 END AS mixed_receipts
      FROM sources s
      LEFT JOIN inventory_item ii ON ii.id = s.inventory_item_id
      LEFT JOIN inventory_batch ib ON ib.id = s.inventory_batch_id
      LEFT JOIN goods_receipt_item gri ON gri.id = COALESCE(ii.receipt_item_id, ib.receipt_item_id)
      LEFT JOIN purchase_order_item poi ON poi.id = COALESCE(s.purchase_order_item_id, gri.purchase_order_item_id)
    `,
      )
      .bind(contractId, contractId)
      .all<ContractCostSource>();
    return rows.results;
  }

  async summary(contractId: number) {
    return this.db
      .prepare(
        `
      SELECT (${CONTRACT_RECOGNITION_MONTH_SQL}) AS recognition_month,
             EXISTS (
               SELECT 1 FROM delivery_order do
               WHERE do.contract_id = c.id AND ${EFFECTIVE_DELIVERY_ORDER_WHERE}
                 AND NOT EXISTS (
                   SELECT 1 FROM delivery_item di WHERE di.delivery_order_id = do.id
                 )
             ) AS missing_items
      FROM contract c
      WHERE c.id = ?
    `,
      )
      .bind(contractId)
      .first<{
        recognition_month: string;
        missing_items: number;
      }>();
  }
}
