/**
 * Single-source SQL snippets for calculating effective shipped quantity for contract items.
 * A delivery item is effective iff:
 * 1. delivery_order.archived_at IS NULL
 * 2. delivery_order.status IN ('shipped', 'delivered')
 */

export const EFFECTIVE_DELIVERY_ORDER_STATUSES = ['shipped', 'delivered'] as const;

export const EFFECTIVE_DELIVERY_ORDER_WHERE = `do.archived_at IS NULL AND do.status IN ('shipped', 'delivered')`;

/**
 * Correlated subquery to calculate effective shipped quantity for a given contract_item (table alias `ci`).
 */
export const CONTRACT_ITEM_SHIPPED_QTY_SQL = `COALESCE((
  SELECT SUM(di.quantity)
  FROM delivery_item di
  JOIN delivery_order do ON do.id = di.delivery_order_id
  WHERE di.contract_item_id = ci.id
    AND ${EFFECTIVE_DELIVERY_ORDER_WHERE}
), 0)`;

/**
 * Correlated subquery to calculate remaining quantity for a given contract_item (table alias `ci`).
 */
export const CONTRACT_ITEM_REMAINING_QTY_SQL = `MAX(0, ci.quantity - ${CONTRACT_ITEM_SHIPPED_QTY_SQL})`;

/**
 * Aggregate subquery grouped by contract_item_id.
 */
export const EFFECTIVE_SHIPPED_BY_ITEM_SQL = `(
  SELECT di.contract_item_id, COALESCE(SUM(di.quantity), 0) AS shipped_quantity
  FROM delivery_item di
  JOIN delivery_order do ON do.id = di.delivery_order_id
  WHERE ${EFFECTIVE_DELIVERY_ORDER_WHERE}
  GROUP BY di.contract_item_id
)`;

export function calculateRemainingQuantity(contractQuantity: number, shippedQuantity: number): number {
  return Math.max(0, contractQuantity - shippedQuantity);
}
