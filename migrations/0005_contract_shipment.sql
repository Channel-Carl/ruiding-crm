-- Slice 3 follow-up: contract shipment records (multiple per contract).

CREATE TABLE contract_shipment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id INTEGER NOT NULL REFERENCES contract (id) ON DELETE RESTRICT,
  tracking_no TEXT,
  shipped_at TEXT,
  recipient_address TEXT,
  recipient_contact TEXT,
  remark TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT
);

CREATE INDEX idx_contract_shipment_contract ON contract_shipment (contract_id, shipped_at DESC, id DESC);
