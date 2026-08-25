-- Slice 3 contract & payment schema.
-- Tables: business_number_counter, contract, contract_opportunity, contract_party,
-- contract_item, payment_installment, payment_receipt.

CREATE TABLE business_number_counter (
  document_type TEXT NOT NULL CHECK (document_type IN ('contract', 'service_case')),
  business_date TEXT NOT NULL,
  last_seq INTEGER NOT NULL CHECK (last_seq BETWEEN 1 AND 999),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (document_type, business_date)
);

CREATE TABLE contract (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_no TEXT NOT NULL
    CHECK (length(contract_no) = 11 AND contract_no LIKE 'RD%'
           AND typeof(contract_no) = 'text'
           AND substr(contract_no, 3, 9) GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed', 'performing', 'completed', 'cancelled')),
  sign_date TEXT,
  effective_date TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  owner_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  payment_terms TEXT,
  delivery_requirement TEXT,
  acceptance_requirement TEXT,
  completion_note TEXT,
  cancelled_reason TEXT,
  created_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  CHECK (
    CASE status
      WHEN 'signed' THEN sign_date IS NOT NULL AND cancelled_reason IS NULL
      WHEN 'performing' THEN sign_date IS NOT NULL AND cancelled_reason IS NULL
      WHEN 'completed' THEN sign_date IS NOT NULL AND cancelled_reason IS NULL
      WHEN 'cancelled' THEN cancelled_reason IS NOT NULL
      ELSE TRUE
    END
  )
);

CREATE UNIQUE INDEX uq_contract_no ON contract (contract_no);
CREATE INDEX idx_contract_sign_date ON contract (sign_date DESC, id DESC);
CREATE INDEX idx_contract_owner_status ON contract (owner_account_id, status, sign_date DESC);
CREATE INDEX idx_contract_active ON contract (status, sign_date DESC)
  WHERE archived_at IS NULL AND status IN ('signed', 'performing');

CREATE TABLE contract_opportunity (
  contract_id INTEGER NOT NULL REFERENCES contract (id) ON DELETE RESTRICT,
  opportunity_id INTEGER NOT NULL REFERENCES opportunity (id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  PRIMARY KEY (contract_id, opportunity_id)
);

CREATE INDEX idx_contract_opp_opp ON contract_opportunity (opportunity_id, contract_id);

CREATE TABLE contract_party (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id INTEGER NOT NULL REFERENCES contract (id) ON DELETE RESTRICT,
  organization_unit_id INTEGER NOT NULL REFERENCES organization_unit (id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('seller', 'buyer', 'payer', 'invoice_party', 'end_user', 'receiver')),
  name_snapshot TEXT NOT NULL,
  address_snapshot TEXT,
  contact_snapshot TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_contract_party ON contract_party (contract_id, organization_unit_id, role);
CREATE INDEX idx_contract_party_contract_role ON contract_party (contract_id, role);
CREATE INDEX idx_contract_party_org ON contract_party (organization_unit_id, role, contract_id);

CREATE TABLE contract_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id INTEGER NOT NULL REFERENCES contract (id) ON DELETE RESTRICT,
  seq_no INTEGER NOT NULL CHECK (seq_no > 0),
  product_id INTEGER REFERENCES product (id) ON DELETE RESTRICT,
  brand_snapshot TEXT NOT NULL,
  model_snapshot TEXT NOT NULL,
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  warranty_months INTEGER NOT NULL DEFAULT 0 CHECK (warranty_months BETWEEN 0 AND 240),
  warranty_start_rule TEXT NOT NULL DEFAULT 'installation' CHECK (warranty_start_rule IN ('delivery', 'installation', 'acceptance', 'specified')),
  specified_warranty_start_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((warranty_start_rule = 'specified') = (specified_warranty_start_date IS NOT NULL))
);

CREATE UNIQUE INDEX uq_contract_item_seq ON contract_item (contract_id, seq_no);
CREATE INDEX idx_contract_item_product ON contract_item (product_id, contract_id);

CREATE TABLE payment_installment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id INTEGER NOT NULL REFERENCES contract (id) ON DELETE RESTRICT,
  seq_no INTEGER NOT NULL CHECK (seq_no > 0),
  name TEXT NOT NULL,
  due_date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  condition_text TEXT,
  cancelled_at TEXT,
  cancelled_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  cancel_reason TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (cancelled_at IS NULL AND cancelled_by_account_id IS NULL AND cancel_reason IS NULL)
    OR (cancelled_at IS NOT NULL AND cancelled_by_account_id IS NOT NULL AND cancel_reason IS NOT NULL)
  )
);

CREATE UNIQUE INDEX uq_payment_installment_seq ON payment_installment (contract_id, seq_no);
CREATE INDEX idx_installment_contract ON payment_installment (contract_id, seq_no);
CREATE INDEX idx_installment_due ON payment_installment (due_date, contract_id) WHERE cancelled_at IS NULL;

CREATE TABLE payment_receipt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_installment_id INTEGER NOT NULL REFERENCES payment_installment (id) ON DELETE RESTRICT,
  received_date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method TEXT NOT NULL CHECK (method IN ('bank_transfer', 'cash', 'other')),
  reference_no TEXT,
  remark TEXT,
  reversal_of_receipt_id INTEGER REFERENCES payment_receipt (id) ON DELETE RESTRICT,
  voided_at TEXT,
  voided_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  void_reason TEXT,
  created_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  CHECK (reversal_of_receipt_id IS NULL OR reversal_of_receipt_id != id),
  CHECK (
    (voided_at IS NULL AND voided_by_account_id IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND voided_by_account_id IS NOT NULL AND void_reason IS NOT NULL)
  )
);

CREATE INDEX idx_receipt_installment ON payment_receipt (payment_installment_id, received_date, id);
CREATE INDEX idx_receipt_reversal ON payment_receipt (reversal_of_receipt_id) WHERE reversal_of_receipt_id IS NOT NULL;
