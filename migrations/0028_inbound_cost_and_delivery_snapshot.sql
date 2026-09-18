-- 0028_inbound_cost_and_delivery_snapshot.sql
-- 1. 采购单新增整单其他成本（运费/关税等）
-- 2. 库存实物与批次新增入库成本字段（inbound_cost_cents）
-- 3. 发货明细新增出库成本快照字段（cost_cents）
-- 4. 幂等回填存量期初与采购实物成本

ALTER TABLE purchase_order ADD COLUMN other_cost_cents INTEGER NOT NULL DEFAULT 0;

ALTER TABLE inventory_item ADD COLUMN inbound_cost_cents INTEGER NOT NULL DEFAULT 0;

ALTER TABLE inventory_batch ADD COLUMN inbound_cost_cents INTEGER NOT NULL DEFAULT 0;

ALTER TABLE delivery_item ADD COLUMN cost_cents INTEGER NOT NULL DEFAULT 0;

-- 回填通过期初入库的实物成本
UPDATE inventory_item
SET inbound_cost_cents = (
  SELECT o.unit_cost_cents
  FROM inventory_movement m
  JOIN inventory_opening_balance o ON m.reference_id = o.id
  WHERE m.inventory_item_id = inventory_item.id
    AND m.reference_type = 'initial_import'
  LIMIT 1
)
WHERE EXISTS (
  SELECT 1
  FROM inventory_movement m
  JOIN inventory_opening_balance o ON m.reference_id = o.id
  WHERE m.inventory_item_id = inventory_item.id
    AND m.reference_type = 'initial_import'
    AND o.unit_cost_cents > 0
);

-- 回填通过期初入库的批次成本
UPDATE inventory_batch
SET inbound_cost_cents = (
  SELECT o.unit_cost_cents
  FROM inventory_movement m
  JOIN inventory_opening_balance o ON m.reference_id = o.id
  WHERE m.inventory_batch_id = inventory_batch.id
    AND m.reference_type = 'initial_import'
  LIMIT 1
)
WHERE EXISTS (
  SELECT 1
  FROM inventory_movement m
  JOIN inventory_opening_balance o ON m.reference_id = o.id
  WHERE m.inventory_batch_id = inventory_batch.id
    AND m.reference_type = 'initial_import'
    AND o.unit_cost_cents > 0
);

-- 回填通过采购收货入库的实物成本
UPDATE inventory_item
SET inbound_cost_cents = (
  SELECT poi.unit_price_cents
  FROM goods_receipt_item gri
  JOIN purchase_order_item poi ON gri.purchase_order_item_id = poi.id
  WHERE gri.id = inventory_item.receipt_item_id
  LIMIT 1
)
WHERE receipt_item_id IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM goods_receipt_item gri
    JOIN purchase_order_item poi ON gri.purchase_order_item_id = poi.id
    WHERE gri.id = inventory_item.receipt_item_id
      AND poi.unit_price_cents > 0
  );
