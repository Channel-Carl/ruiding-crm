-- Align existing active payment plans with the actual contract amount.
-- Only the final active installment is adjusted, and only when doing so preserves
-- both the contract-level and installment-level effective receipt floors.
WITH active_plan AS (
  SELECT contract_id, SUM(amount_cents) AS total_cents
  FROM payment_installment
  WHERE cancelled_at IS NULL
  GROUP BY contract_id
),
final_installment AS (
  SELECT installment.id, installment.contract_id, installment.amount_cents
  FROM payment_installment installment
  WHERE installment.cancelled_at IS NULL
    AND installment.id = (
      SELECT candidate.id
      FROM payment_installment candidate
      WHERE candidate.contract_id = installment.contract_id
        AND candidate.cancelled_at IS NULL
      ORDER BY candidate.seq_no DESC, candidate.id DESC
      LIMIT 1
    )
),
safe_adjustment AS (
  SELECT
    final_installment.id,
    contract.actual_amount_cents - active_plan.total_cents AS delta_cents
  FROM contract
  JOIN active_plan ON active_plan.contract_id = contract.id
  JOIN final_installment ON final_installment.contract_id = contract.id
  WHERE contract.status <> 'cancelled'
    AND contract.actual_amount_cents > 0
    AND contract.actual_amount_cents <> active_plan.total_cents
    AND contract.actual_amount_cents >= COALESCE((
      SELECT SUM(receipt.amount_cents)
      FROM payment_receipt receipt
      JOIN payment_installment receipt_installment
        ON receipt_installment.id = receipt.payment_installment_id
      WHERE receipt_installment.contract_id = contract.id
        AND receipt.voided_at IS NULL
        AND receipt.reversal_of_receipt_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM payment_receipt reversal
          WHERE reversal.reversal_of_receipt_id = receipt.id
            AND reversal.voided_at IS NULL
        )
    ), 0)
    AND final_installment.amount_cents
      + contract.actual_amount_cents
      - active_plan.total_cents > 0
    AND final_installment.amount_cents
      + contract.actual_amount_cents
      - active_plan.total_cents >= COALESCE((
        SELECT SUM(receipt.amount_cents)
        FROM payment_receipt receipt
        WHERE receipt.payment_installment_id = final_installment.id
          AND receipt.voided_at IS NULL
          AND receipt.reversal_of_receipt_id IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM payment_receipt reversal
            WHERE reversal.reversal_of_receipt_id = receipt.id
              AND reversal.voided_at IS NULL
          )
      ), 0)
)
UPDATE payment_installment
SET amount_cents = amount_cents + (
      SELECT delta_cents FROM safe_adjustment WHERE safe_adjustment.id = payment_installment.id
    ),
    row_version = row_version + 1
WHERE id IN (SELECT id FROM safe_adjustment);
