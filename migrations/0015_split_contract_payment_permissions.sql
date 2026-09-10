CREATE TABLE account_permission_new (
  account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  module TEXT NOT NULL CHECK (module IN ('customer_map','research','opportunity','work','contract','payment','asset','service','dashboard','system')),
  can_view INTEGER NOT NULL DEFAULT 0 CHECK (can_view IN (0, 1)),
  can_edit INTEGER NOT NULL DEFAULT 0 CHECK (can_edit IN (0, 1)),
  can_archive INTEGER NOT NULL DEFAULT 0 CHECK (can_archive IN (0, 1)),
  can_view_contract_amount INTEGER NOT NULL DEFAULT 0 CHECK (can_view_contract_amount IN (0, 1)),
  can_view_actual_contract_amount INTEGER NOT NULL DEFAULT 0 CHECK (can_view_actual_contract_amount IN (0, 1)),
  can_view_contract_buyer INTEGER NOT NULL DEFAULT 0 CHECK (can_view_contract_buyer IN (0, 1)),
  can_view_payment_status INTEGER NOT NULL DEFAULT 0 CHECK (can_view_payment_status IN (0, 1)),
  updated_at TEXT NOT NULL,
  updated_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  PRIMARY KEY (account_id, module),
  CHECK ((can_edit = 0 AND can_archive = 0) OR can_view = 1),
  CHECK (
    (can_view_contract_amount = 0 AND can_view_actual_contract_amount = 0 AND can_view_contract_buyer = 0 AND can_view_payment_status = 0)
    OR (module = 'contract' AND can_view = 1)
  )
);

INSERT INTO account_permission_new (
  account_id, module, can_view, can_edit, can_archive,
  can_view_contract_amount, can_view_actual_contract_amount,
  can_view_contract_buyer, can_view_payment_status,
  updated_at, updated_by_account_id
)
SELECT
  account_id, module, can_view, can_edit, can_archive,
  CASE WHEN module = 'contract' THEN can_view ELSE 0 END,
  CASE WHEN module = 'contract' THEN can_view ELSE 0 END,
  CASE WHEN module = 'contract' THEN can_view ELSE 0 END,
  CASE WHEN module = 'contract' THEN can_view ELSE 0 END,
  updated_at, updated_by_account_id
FROM account_permission;

INSERT INTO account_permission_new (
  account_id, module, can_view, can_edit, can_archive,
  can_view_contract_amount, can_view_actual_contract_amount,
  can_view_contract_buyer, can_view_payment_status,
  updated_at, updated_by_account_id
)
SELECT
  account_id, 'payment', can_view, can_edit, 0,
  0, 0, 0, 0,
  updated_at, updated_by_account_id
FROM account_permission
WHERE module = 'contract';

DROP TABLE account_permission;
ALTER TABLE account_permission_new RENAME TO account_permission;
