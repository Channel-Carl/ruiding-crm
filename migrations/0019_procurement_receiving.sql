-- Migration 0019: Procurement and Goods Receiving
-- Frozen physical data model section 16.4

CREATE TABLE purchase_order (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL,
  supplier_id INTEGER NOT NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  currency TEXT NOT NULL DEFAULT 'CNY' CHECK(currency IN ('CNY','USD','EUR','JPY','GBP','CHF','HKD','AUD','CAD','SGD')),
  fx_rate INTEGER NOT NULL DEFAULT 100000000 CHECK(fx_rate > 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'ordered', 'closed', 'cancelled')),
  total_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK(total_amount_cents >= 0),
  owner_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  order_date TEXT NULL,
  expected_delivery_date TEXT NULL,
  is_direct_ship INTEGER NOT NULL DEFAULT 0 CHECK(is_direct_ship IN (0,1)),
  direct_contract_id INTEGER NULL REFERENCES contract(id) ON DELETE RESTRICT,
  remark TEXT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NULL,
  archived_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_purchase_order_no ON purchase_order(order_no);
CREATE INDEX idx_purchase_order_supplier ON purchase_order(supplier_id);
CREATE INDEX idx_purchase_order_status ON purchase_order(status) WHERE archived_at IS NULL;

CREATE TABLE purchase_order_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_order(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  ordered_quantity INTEGER NOT NULL CHECK(ordered_quantity > 0),
  cancelled_quantity INTEGER NOT NULL DEFAULT 0 CHECK(cancelled_quantity >= 0),
  unit_price_cents INTEGER NOT NULL CHECK(unit_price_cents >= 0),
  total_price_cents INTEGER NOT NULL CHECK(total_price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'CNY',
  fx_rate INTEGER NOT NULL DEFAULT 100000000,
  expected_date TEXT NULL,
  remark TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_po_item_order ON purchase_order_item(purchase_order_id);
CREATE INDEX idx_po_item_product ON purchase_order_item(product_id);

CREATE TABLE purchase_logistics_batch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_order(id) ON DELETE RESTRICT,
  batch_no TEXT NOT NULL,
  carrier_name TEXT NULL,
  tracking_no TEXT NULL,
  is_cross_border INTEGER NOT NULL DEFAULT 0 CHECK(is_cross_border IN (0,1)),
  shipped_date TEXT NULL,
  estimated_arrival_date TEXT NULL,
  actual_arrival_date TEXT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'in_transit', 'customs', 'arrived', 'cancelled')),
  remark TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_po_logistics_order ON purchase_logistics_batch(purchase_order_id);

CREATE TABLE goods_receipt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_no TEXT NOT NULL,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_order(id) ON DELETE RESTRICT,
  logistics_batch_id INTEGER NULL REFERENCES purchase_logistics_batch(id) ON DELETE RESTRICT,
  receipt_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'confirmed', 'reversed')),
  received_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  remark TEXT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_goods_receipt_no ON goods_receipt(receipt_no);
CREATE INDEX idx_goods_receipt_po ON goods_receipt(purchase_order_id);

CREATE TABLE goods_receipt_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goods_receipt_id INTEGER NOT NULL REFERENCES goods_receipt(id) ON DELETE RESTRICT,
  purchase_order_item_id INTEGER NOT NULL REFERENCES purchase_order_item(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  quality_status TEXT NOT NULL DEFAULT 'qualified' CHECK(quality_status IN ('pending_inspection', 'qualified', 'unqualified')),
  inventory_mode TEXT NOT NULL CHECK(inventory_mode IN ('serial', 'batch')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_gr_item_receipt ON goods_receipt_item(goods_receipt_id);
CREATE INDEX idx_gr_item_po_item ON goods_receipt_item(purchase_order_item_id);

CREATE TABLE purchase_item_change (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_item_id INTEGER NOT NULL REFERENCES purchase_order_item(id) ON DELETE RESTRICT,
  change_type TEXT NOT NULL CHECK(change_type IN ('quantity_cancel', 'price_change')),
  previous_quantity INTEGER NOT NULL,
  new_quantity INTEGER NOT NULL,
  previous_price_cents INTEGER NOT NULL,
  new_price_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,
  changed_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_po_item_change_item ON purchase_item_change(purchase_order_item_id);
