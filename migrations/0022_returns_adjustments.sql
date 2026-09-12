-- Migration 0022: 销售退回待检、采购退货、期初登记与管理员库存调整

CREATE TABLE sales_return (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_no TEXT NOT NULL,
  contract_id INTEGER NOT NULL REFERENCES contract(id) ON DELETE RESTRICT,
  delivery_order_id INTEGER NOT NULL REFERENCES delivery_order(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'received', 'inspected', 'completed', 'cancelled')),
  return_date TEXT NOT NULL,
  reason TEXT NOT NULL,
  action_after_inspection TEXT NOT NULL DEFAULT 'refulfill' CHECK(action_after_inspection IN ('refulfill', 'cancel_order', 'unsettled')),
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_sales_return_no ON sales_return(return_no);
CREATE INDEX idx_sales_return_contract ON sales_return(contract_id);

CREATE TABLE sales_return_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sales_return_id INTEGER NOT NULL REFERENCES sales_return(id) ON DELETE RESTRICT,
  delivery_item_id INTEGER NOT NULL REFERENCES delivery_item(id) ON DELETE RESTRICT,
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  quality_status TEXT NOT NULL DEFAULT 'pending_inspection',
  notes TEXT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sales_return_item_return ON sales_return_item(sales_return_id);

CREATE TABLE purchase_return (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_no TEXT NOT NULL,
  supplier_id INTEGER NOT NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  goods_receipt_id INTEGER NOT NULL REFERENCES goods_receipt(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'shipped', 'completed', 'cancelled')),
  return_date TEXT NOT NULL,
  reason TEXT NOT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_purchase_return_no ON purchase_return(return_no);
CREATE INDEX idx_purchase_return_supplier ON purchase_return(supplier_id);

CREATE TABLE purchase_return_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_return_id INTEGER NOT NULL REFERENCES purchase_return(id) ON DELETE RESTRICT,
  goods_receipt_item_id INTEGER NOT NULL REFERENCES goods_receipt_item(id) ON DELETE RESTRICT,
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  refund_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK(refund_amount_cents >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_purch_return_item_return ON purchase_return_item(purchase_return_id);

CREATE TABLE inventory_adjustment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  adjustment_no TEXT NOT NULL,
  adjustment_type TEXT NOT NULL CHECK(adjustment_type IN ('stock_in_opening', 'stock_in_found', 'stock_out_loss', 'stock_out_scrap', 'quantity_correction')),
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  quantity_delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  evidence_notes TEXT NOT NULL,
  approved_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_inventory_adjustment_no ON inventory_adjustment(adjustment_no);
CREATE INDEX idx_inv_adj_item ON inventory_adjustment(inventory_item_id);
CREATE INDEX idx_inv_adj_batch ON inventory_adjustment(inventory_batch_id);

CREATE TABLE inventory_opening_balance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  inventory_mode TEXT NOT NULL CHECK(inventory_mode IN ('serial', 'batch')),
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  unit_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'CNY',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'confirmed')),
  confirmed_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT,
  notes TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_opening_bal_product ON inventory_opening_balance(product_id);
