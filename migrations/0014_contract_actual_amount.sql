ALTER TABLE contract
ADD COLUMN actual_amount_cents INTEGER NOT NULL DEFAULT 0
CHECK (actual_amount_cents >= 0);

UPDATE contract
SET actual_amount_cents = amount_cents;
