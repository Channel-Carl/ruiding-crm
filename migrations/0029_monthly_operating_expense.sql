CREATE TABLE monthly_operating_expense (
  expense_month TEXT PRIMARY KEY NOT NULL
    CHECK (expense_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
      AND substr(expense_month, 1, 4) BETWEEN '0001' AND '9999'
      AND substr(expense_month, 6, 2) BETWEEN '01' AND '12'),
  outbound_freight_cents INTEGER CHECK (outbound_freight_cents IS NULL OR
    (typeof(outbound_freight_cents) = 'integer' AND outbound_freight_cents BETWEEN 0 AND 9007199254740991)),
  labor_cents INTEGER CHECK (labor_cents IS NULL OR
    (typeof(labor_cents) = 'integer' AND labor_cents BETWEEN 0 AND 9007199254740991)),
  rent_cents INTEGER CHECK (rent_cents IS NULL OR
    (typeof(rent_cents) = 'integer' AND rent_cents BETWEEN 0 AND 9007199254740991)),
  other_cents INTEGER CHECK (other_cents IS NULL OR
    (typeof(other_cents) = 'integer' AND other_cents BETWEEN 0 AND 9007199254740991)),
  remark TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed')),
  created_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  updated_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  CHECK (status != 'confirmed' OR (outbound_freight_cents IS NOT NULL AND labor_cents IS NOT NULL
    AND rent_cents IS NOT NULL AND other_cents IS NOT NULL))
);
