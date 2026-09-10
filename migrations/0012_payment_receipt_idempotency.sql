ALTER TABLE payment_receipt ADD COLUMN idempotency_key TEXT;

CREATE UNIQUE INDEX uq_receipt_idempotency
  ON payment_receipt(payment_installment_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX uq_receipt_active_reversal
  ON payment_receipt(reversal_of_receipt_id)
  WHERE reversal_of_receipt_id IS NOT NULL AND voided_at IS NULL;
