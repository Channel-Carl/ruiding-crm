-- Migration 0020: Contract Supply and Allocation
-- Frozen physical data model section 16.5

ALTER TABLE contract_item ADD COLUMN required_delivery_date TEXT NULL;

CREATE TABLE contract_item_fulfillment_baseline (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_item_id INTEGER NOT NULL REFERENCES contract_item(id) ON DELETE RESTRICT,
  historical_fulfilled_quantity INTEGER NOT NULL CHECK(historical_fulfilled_quantity >= 0),
  verified_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  evidence_notes TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_fulfillment_baseline_item ON contract_item_fulfillment_baseline(contract_item_id);

CREATE TABLE supply_allocation (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_item_id INTEGER NOT NULL REFERENCES contract_item(id) ON DELETE RESTRICT,
  allocation_source_type TEXT NOT NULL CHECK(allocation_source_type IN ('on_hand_item', 'on_hand_batch', 'purchase_item')),
  inventory_item_id INTEGER NULL REFERENCES inventory_item(id) ON DELETE RESTRICT,
  inventory_batch_id INTEGER NULL REFERENCES inventory_batch(id) ON DELETE RESTRICT,
  purchase_order_item_id INTEGER NULL REFERENCES purchase_order_item(id) ON DELETE RESTRICT,
  allocated_quantity INTEGER NOT NULL CHECK(allocated_quantity > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'released', 'consumed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_supply_alloc_contract_item ON supply_allocation(contract_item_id, status);
CREATE INDEX idx_supply_alloc_item ON supply_allocation(inventory_item_id) WHERE status = 'active';
CREATE INDEX idx_supply_alloc_po_item ON supply_allocation(purchase_order_item_id) WHERE status = 'active';

CREATE TABLE supply_allocation_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supply_allocation_id INTEGER NOT NULL REFERENCES supply_allocation(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type IN ('locked', 'released', 'converted_to_on_hand', 'reassigned', 'consumed')),
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  reason TEXT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_alloc_event_allocation ON supply_allocation_event(supply_allocation_id);
