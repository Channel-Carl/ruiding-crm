-- 0026_inventory_item_inbound_date.sql
-- 序列号实物新增“入库日期”，作为先进先出（FIFO）选货与台账展示的单一事实源。
-- 采购收货取收货单的收货日期；其余来源（如期初建账）取实物建档的北京日期。

PRAGMA defer_foreign_keys = ON;

CREATE TABLE inventory_item_new (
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
  inbound_date TEXT NOT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NULL,
  archived_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT
);

INSERT INTO inventory_item_new (
  id, brand, model, serial_no, normalized_serial_no, product_id, supplier_id,
  ownership, custody_status, intended_use, quality_status, receipt_item_id,
  inbound_date, row_version, created_at, updated_at, archived_at, archived_by_account_id
)
SELECT
  i.id, i.brand, i.model, i.serial_no, i.normalized_serial_no, i.product_id, i.supplier_id,
  i.ownership, i.custody_status, i.intended_use, i.quality_status, i.receipt_item_id,
  COALESCE(
    (
      SELECT gr.receipt_date
      FROM goods_receipt_item gri
      JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id
      WHERE gri.id = i.receipt_item_id
    ),
    date(i.created_at, '+8 hours')
  ),
  i.row_version, i.created_at, i.updated_at, i.archived_at, i.archived_by_account_id
FROM inventory_item i
ORDER BY i.id;

DROP TABLE inventory_item;
ALTER TABLE inventory_item_new RENAME TO inventory_item;

CREATE UNIQUE INDEX uq_inventory_item_brand_serial ON inventory_item(brand, normalized_serial_no);
CREATE INDEX idx_inventory_item_product ON inventory_item(product_id);
CREATE INDEX idx_inventory_item_status ON inventory_item(custody_status, quality_status, ownership);

INSERT INTO sqlite_sequence (name, seq)
SELECT 'inventory_item', COALESCE((SELECT MAX(id) FROM inventory_item), 0)
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'inventory_item');
UPDATE sqlite_sequence
   SET seq = CASE
     WHEN seq < COALESCE((SELECT MAX(id) FROM inventory_item), 0)
     THEN COALESCE((SELECT MAX(id) FROM inventory_item), 0)
     ELSE seq
   END
 WHERE name = 'inventory_item';

PRAGMA defer_foreign_keys = OFF;
