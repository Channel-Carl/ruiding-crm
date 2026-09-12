-- 0018_inventory_identity_ledger.sql
-- 序列号实物、更正历史、数量批次、设备占位链接与不可变库存流水

CREATE TABLE inventory_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  serial_no TEXT NOT NULL,
  normalized_serial_no TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  supplier_id INTEGER NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  ownership TEXT NOT NULL DEFAULT 'company' CHECK(ownership IN ('company', 'customer', 'supplier')),
  custody_status TEXT NOT NULL DEFAULT 'company' CHECK(custody_status IN ('company', 'supplier', 'in_transit', 'customer', 'repair_facility', 'unknown')),
  intended_use TEXT NOT NULL DEFAULT 'sale' CHECK(intended_use IN ('sale', 'demo', 'internal')),
  quality_status TEXT NOT NULL DEFAULT 'pending_inspection' CHECK(quality_status IN ('pending_inspection', 'qualified', 'repair', 'unqualified', 'scrapped')),
  receipt_item_id INTEGER NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NULL,
  archived_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_inventory_item_brand_serial ON inventory_item(brand, normalized_serial_no);
CREATE INDEX idx_inventory_item_product ON inventory_item(product_id);
CREATE INDEX idx_inventory_item_status ON inventory_item(custody_status, quality_status, ownership);

CREATE TABLE inventory_item_serial_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inventory_item_id INTEGER NOT NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  previous_serial_no TEXT NOT NULL,
  new_serial_no TEXT NOT NULL,
  reason TEXT NOT NULL,
  changed_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_item_serial_hist_item ON inventory_item_serial_history(inventory_item_id);

CREATE TABLE inventory_batch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_no TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  supplier_id INTEGER NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  receipt_item_id INTEGER NULL,
  on_hand_quantity INTEGER NOT NULL DEFAULT 0 CHECK(on_hand_quantity >= 0),
  allocated_quantity INTEGER NOT NULL DEFAULT 0 CHECK(allocated_quantity >= 0),
  ownership TEXT NOT NULL DEFAULT 'company' CHECK(ownership IN ('company', 'customer', 'supplier')),
  custody_status TEXT NOT NULL DEFAULT 'company' CHECK(custody_status IN ('company', 'supplier', 'in_transit', 'customer', 'repair_facility', 'unknown')),
  intended_use TEXT NOT NULL DEFAULT 'sale' CHECK(intended_use IN ('sale', 'demo', 'internal')),
  quality_status TEXT NOT NULL DEFAULT 'qualified' CHECK(quality_status IN ('pending_inspection', 'qualified', 'repair', 'unqualified', 'scrapped')),
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_inventory_batch_no ON inventory_batch(batch_no);
CREATE INDEX idx_inventory_batch_product ON inventory_batch(product_id);

CREATE TABLE asset_inventory_item_link (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id INTEGER NOT NULL REFERENCES asset(id) ON DELETE RESTRICT,
  inventory_item_id INTEGER NOT NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  linked_at TEXT NOT NULL,
  unlinked_at TEXT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_asset_item_link_asset ON asset_inventory_item_link(asset_id, is_active);
CREATE INDEX idx_asset_item_link_item ON asset_inventory_item_link(inventory_item_id, is_active);

CREATE TABLE inventory_movement (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  movement_type TEXT NOT NULL CHECK(movement_type IN ('receipt', 'issue', 'sales_return', 'purchase_return', 'adjustment', 'reversal')),
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  from_custody_status TEXT NOT NULL,
  to_custody_status TEXT NOT NULL,
  reference_type TEXT NOT NULL CHECK(reference_type IN ('goods_receipt', 'delivery_order', 'sales_return', 'purchase_return', 'inventory_adjustment', 'initial_import')),
  reference_id INTEGER NOT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_inv_movement_item ON inventory_movement(inventory_item_id);
CREATE INDEX idx_inv_movement_batch ON inventory_movement(inventory_batch_id);
CREATE INDEX idx_inv_movement_ref ON inventory_movement(reference_type, reference_id);
