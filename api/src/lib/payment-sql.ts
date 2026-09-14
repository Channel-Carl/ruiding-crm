/**
 * Single-source SQL snippets for calculating effective received cents for contracts.
 * A payment receipt is effective iff:
 * 1. voided_at IS NULL
 * 2. reversal_of_receipt_id IS NULL (is not itself a reversal entry)
 * 3. NO active receipt exists where reversal_of_receipt_id = receipt.id AND voided_at IS NULL
 */

export const EFFECTIVE_RECEIPT_WHERE_CLAUSE = `r.voided_at IS NULL
  AND r.reversal_of_receipt_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM payment_receipt rev
    WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
  )`;

export const EFFECTIVE_CONTRACT_RECEIVED_SQL = `COALESCE((
  SELECT SUM(r.amount_cents) FROM payment_receipt r
  JOIN payment_installment receipt_installment
    ON receipt_installment.id = r.payment_installment_id
  WHERE receipt_installment.contract_id = c.id AND ${EFFECTIVE_RECEIPT_WHERE_CLAUSE}
), 0)`;

export const EFFECTIVE_RECEIPT_SUM = `(
  SELECT COALESCE(SUM(r.amount_cents), 0)
  FROM payment_receipt r
  JOIN payment_installment i ON i.id = r.payment_installment_id
  WHERE i.contract_id = c.id AND ${EFFECTIVE_RECEIPT_WHERE_CLAUSE}
)`;

export const EFFECTIVE_RECEIPTS_BY_CONTRACT_SQL = `(
  SELECT i.contract_id, COALESCE(SUM(r.amount_cents), 0) AS received_cents
  FROM payment_receipt r
  JOIN payment_installment i ON i.id = r.payment_installment_id
  WHERE ${EFFECTIVE_RECEIPT_WHERE_CLAUSE}
  GROUP BY i.contract_id
)`;

/** Receivable, settlement, and payment progress are based on the actual contract amount. */
export const CONTRACT_RECEIVABLE_TARGET_SQL = 'c.actual_amount_cents';

export function contractReceivableTargetCents(contract: { actual_amount_cents: number }): number {
  return contract.actual_amount_cents;
}
