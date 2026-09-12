-- Migration 0021: 交付履约、签收与历史发货切换
-- Tables: delivery_order, delivery_item, delivery_receipt, delivery_receipt_item, delivery_reversal

CREATE TABLE delivery_order (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_no TEXT NOT NULL,
  contract_id INTEGER NOT NULL REFERENCES contract(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'ready', 'shipped', 'delivered', 'cancelled', 'reversed')),
  shipped_date TEXT NULL,
  carrier_name TEXT NULL,
  tracking_no TEXT NULL,
  recipient_name TEXT NULL,
  recipient_phone TEXT NULL,
  shipping_address TEXT NULL,
  is_direct_ship INTEGER NOT NULL DEFAULT 0 CHECK(is_direct_ship IN (0,1)),
  direct_purchase_order_id INTEGER NULL REFERENCES purchase_order(id) ON DELETE RESTRICT,
  remark TEXT NULL,
  legacy_shipment_id INTEGER NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NULL,
  archived_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX uq_delivery_order_no ON delivery_order(delivery_no);
CREATE UNIQUE INDEX uq_delivery_legacy_shipment ON delivery_order(legacy_shipment_id) WHERE legacy_shipment_id IS NOT NULL;
CREATE INDEX idx_delivery_order_contract ON delivery_order(contract_id);
CREATE INDEX idx_delivery_order_status ON delivery_order(status) WHERE archived_at IS NULL;
CREATE INDEX idx_delivery_shipped_date ON delivery_order(shipped_date) WHERE status IN ('shipped', 'delivered');

CREATE TABLE delivery_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_order_id INTEGER NOT NULL REFERENCES delivery_order(id) ON DELETE RESTRICT,
  contract_item_id INTEGER NOT NULL REFERENCES contract_item(id) ON DELETE RESTRICT,
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  target_asset_id INTEGER NULL REFERENCES asset(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_delivery_item_order ON delivery_item(delivery_order_id);
CREATE INDEX idx_delivery_item_contract_item ON delivery_item(contract_item_id);
CREATE INDEX idx_delivery_item_inv_item ON delivery_item(inventory_item_id);

CREATE TABLE delivery_receipt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_order_id INTEGER NOT NULL REFERENCES delivery_order(id) ON DELETE RESTRICT,
  receipt_date TEXT NOT NULL,
  recipient_sign_name TEXT NULL,
  notes TEXT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_delivery_receipt_order ON delivery_receipt(delivery_order_id);

CREATE TABLE delivery_receipt_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_receipt_id INTEGER NOT NULL REFERENCES delivery_receipt(id) ON DELETE RESTRICT,
  delivery_item_id INTEGER NOT NULL REFERENCES delivery_item(id) ON DELETE RESTRICT,
  received_quantity INTEGER NOT NULL CHECK(received_quantity > 0),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_deliv_rcpt_item_receipt ON delivery_receipt_item(delivery_receipt_id);

CREATE TABLE delivery_reversal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_order_id INTEGER NOT NULL REFERENCES delivery_order(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL,
  reversed_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_delivery_reversal_order ON delivery_reversal(delivery_order_id);

-- 数据迁移：将旧 contract_shipment 历史发货一对一映射至 delivery_order
INSERT INTO delivery_order (
  delivery_no,
  contract_id,
  status,
  shipped_date,
  carrier_name,
  tracking_no,
  recipient_name,
  recipient_phone,
  shipping_address,
  is_direct_ship,
  direct_purchase_order_id,
  remark,
  legacy_shipment_id,
  row_version,
  created_at,
  updated_at,
  archived_at,
  archived_by_account_id
)
SELECT
  'DO-LEGACY-' || cs.id,
  cs.contract_id,
  CASE WHEN cs.shipped_at IS NOT NULL THEN 'shipped' ELSE 'draft' END,
  cs.shipped_at,
  NULL,
  cs.tracking_no,
  cs.recipient_contact,
  NULL,
  cs.recipient_address,
  0,
  NULL,
  cs.remark,
  cs.id,
  cs.row_version,
  cs.created_at,
  cs.updated_at,
  cs.archived_at,
  cs.archived_by_account_id
FROM contract_shipment cs;
