-- 0027_opening_balance_inbound_date.sql
-- 期初库存新增“入库日期”，用于在确认建账时写入 inventory_item.inbound_date，
-- 保证历史存量设备按真实的入库日期参与先进先出（FIFO）与台账展示。

PRAGMA defer_foreign_keys = ON;

CREATE TABLE inventory_opening_balance_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  inventory_mode TEXT NOT NULL CHECK(inventory_mode IN ('serial', 'batch')),
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  unit_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'CNY',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'confirmed')),
  confirmed_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT,
  inbound_date TEXT NOT NULL,
  notes TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO inventory_opening_balance_new (
  id, product_id, inventory_mode, quantity, unit_cost_cents, currency,
  status, confirmed_by_account_id, inbound_date, notes, created_at, updated_at
)
SELECT
  id, product_id, inventory_mode, quantity, unit_cost_cents, currency,
  status, confirmed_by_account_id,
  COALESCE(date(created_at, '+8 hours'), '2026-01-01'),
  notes, created_at, updated_at
FROM inventory_opening_balance
ORDER BY id;

DROP TABLE inventory_opening_balance;
ALTER TABLE inventory_opening_balance_new RENAME TO inventory_opening_balance;

CREATE INDEX idx_opening_bal_product ON inventory_opening_balance(product_id);

INSERT INTO sqlite_sequence (name, seq)
SELECT 'inventory_opening_balance', COALESCE((SELECT MAX(id) FROM inventory_opening_balance), 0)
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'inventory_opening_balance');
UPDATE sqlite_sequence
   SET seq = CASE
     WHEN seq < COALESCE((SELECT MAX(id) FROM inventory_opening_balance), 0)
     THEN COALESCE((SELECT MAX(id) FROM inventory_opening_balance), 0)
     ELSE seq
   END
 WHERE name = 'inventory_opening_balance';

PRAGMA defer_foreign_keys = OFF;
