-- FIFO uses the business inbound date, never the database creation timestamp.
-- Missing or conflicting historical dates fail the migration instead of guessing.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE inventory_batch_new (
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
  inbound_date TEXT NOT NULL CHECK(length(inbound_date) = 10 AND date(inbound_date, '+0 days') IS NOT NULL AND date(inbound_date, '+0 days') = inbound_date),
  inbound_cost_cents INTEGER NOT NULL DEFAULT 0,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

WITH inbound_sources AS (
  SELECT b.id AS batch_id, gr.receipt_date AS inbound_date
  FROM inventory_batch b
  JOIN goods_receipt_item gri ON gri.id = b.receipt_item_id
  JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id
  UNION ALL
  SELECT im.inventory_batch_id, gr.receipt_date
  FROM inventory_movement im JOIN goods_receipt gr ON gr.id = im.reference_id
  WHERE im.reference_type = 'goods_receipt' AND im.movement_type = 'receipt'
  UNION ALL
  SELECT im.inventory_batch_id, ob.inbound_date
  FROM inventory_movement im JOIN inventory_opening_balance ob ON ob.id = im.reference_id
  WHERE im.reference_type = 'initial_import'
), dates AS (
  SELECT batch_id, CASE WHEN COUNT(DISTINCT inbound_date) = 1 THEN MIN(inbound_date) END AS inbound_date
  FROM inbound_sources GROUP BY batch_id
)
INSERT INTO inventory_batch_new (
  id, batch_no, product_id, supplier_id, receipt_item_id, on_hand_quantity, allocated_quantity,
  ownership, custody_status, intended_use, quality_status, inbound_date, inbound_cost_cents,
  row_version, created_at, updated_at
)
SELECT b.id, b.batch_no, b.product_id, b.supplier_id, b.receipt_item_id,
       b.on_hand_quantity, b.allocated_quantity, b.ownership, b.custody_status,
       b.intended_use, b.quality_status, d.inbound_date, b.inbound_cost_cents,
       b.row_version, b.created_at, b.updated_at
FROM inventory_batch b LEFT JOIN dates d ON d.batch_id = b.id ORDER BY b.id;

-- Preserve the sequence even if the highest historical ID was deleted.
INSERT INTO sqlite_sequence (name, seq)
SELECT 'inventory_batch_new', COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'inventory_batch'), 0)
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'inventory_batch_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'inventory_batch'), 0))
WHERE name = 'inventory_batch_new';

DROP TABLE inventory_batch;
ALTER TABLE inventory_batch_new RENAME TO inventory_batch;
CREATE UNIQUE INDEX uq_inventory_batch_no ON inventory_batch(batch_no);
CREATE INDEX idx_inventory_batch_product ON inventory_batch(product_id);
CREATE INDEX idx_inventory_batch_fifo ON inventory_batch(product_id, inbound_date, id);
PRAGMA defer_foreign_keys = OFF;
