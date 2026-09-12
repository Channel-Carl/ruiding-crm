-- Migration 0023: 成本与多版本费用分摊

CREATE TABLE cost_component (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  component_type TEXT NOT NULL CHECK(component_type IN ('purchase_price', 'freight_insurance', 'customs_duty', 'customs_clearance', 'domestic_logistics', 'other_direct')),
  purchase_order_id INTEGER NULL REFERENCES purchase_order(id) ON DELETE RESTRICT,
  goods_receipt_id INTEGER NULL REFERENCES goods_receipt(id) ON DELETE RESTRICT,
  delivery_order_id INTEGER NULL REFERENCES delivery_order(id) ON DELETE RESTRICT,
  amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'CNY',
  fx_rate INTEGER NOT NULL DEFAULT 100000000 CHECK(fx_rate > 0),
  cny_amount_cents INTEGER NOT NULL CHECK(cny_amount_cents >= 0),
  is_estimated INTEGER NOT NULL DEFAULT 0 CHECK(is_estimated IN (0,1)),
  evidence_notes TEXT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_cost_component_po ON cost_component(purchase_order_id);
CREATE INDEX idx_cost_component_gr ON cost_component(goods_receipt_id);
CREATE INDEX idx_cost_component_do ON cost_component(delivery_order_id);

CREATE TABLE cost_allocation_version (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cost_component_id INTEGER NOT NULL REFERENCES cost_component(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK(version_number >= 1),
  allocation_method TEXT NOT NULL DEFAULT 'purchase_amount_ratio' CHECK(allocation_method IN ('purchase_amount_ratio', 'manual')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'confirmed', 'superseded')),
  total_allocated_cny_cents INTEGER NOT NULL CHECK(total_allocated_cny_cents >= 0),
  confirmed_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT,
  confirmed_at TEXT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_cost_alloc_version ON cost_allocation_version(cost_component_id, version_number);

CREATE TABLE cost_allocation_entry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cost_allocation_version_id INTEGER NOT NULL REFERENCES cost_allocation_version(id) ON DELETE RESTRICT,
  target_type TEXT NOT NULL CHECK(target_type IN ('inventory_item', 'inventory_batch')),
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  allocated_cny_cents INTEGER NOT NULL CHECK(allocated_cny_cents >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cost_entry_version ON cost_allocation_entry(cost_allocation_version_id);
CREATE INDEX idx_cost_entry_item ON cost_allocation_entry(inventory_item_id);
CREATE INDEX idx_cost_entry_batch ON cost_allocation_entry(inventory_batch_id);

CREATE TABLE cost_confirmation_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL CHECK(target_type IN ('inventory_item', 'inventory_batch')),
  target_id INTEGER NOT NULL,
  confirmation_status TEXT NOT NULL CHECK(confirmation_status IN ('pending', 'estimated', 'confirmed')),
  total_cost_cny_cents INTEGER NOT NULL CHECK(total_cost_cny_cents >= 0),
  notes TEXT NULL,
  confirmed_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cost_confirm_event_target ON cost_confirmation_event(target_type, target_id);
