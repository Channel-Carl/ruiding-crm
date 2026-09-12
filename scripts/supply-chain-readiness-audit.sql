-- =============================================================================
-- 供应链第一阶段就绪度盘点 SQL（只读聚合，rows_written=0）
-- 适用环境：生产/预览/本地 D1（当前 migration 0016 基线）
-- 规则：不输出联系方式、收件人或具体正文，仅输出统计聚合，用于评估履约核对工作量
-- =============================================================================

-- 1. 产品目录现状（52 款在售产品配置就绪度）
SELECT 
  COUNT(*) AS total_products,
  SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active_products,
  SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END) AS inactive_products
FROM product;

-- 2. 签署/执行中（performing）合同与合同明细缺失 product_id 聚合
SELECT 
  c.status AS contract_status,
  COUNT(DISTINCT c.id) AS contract_count,
  COUNT(ci.id) AS total_contract_items,
  SUM(CASE WHEN ci.product_id IS NULL THEN 1 ELSE 0 END) AS items_missing_product_id,
  SUM(CASE WHEN ci.product_id IS NOT NULL THEN 1 ELSE 0 END) AS items_with_product_id
FROM contract c
JOIN contract_item ci ON ci.contract_id = c.id
WHERE c.status IN ('signed', 'performing')
GROUP BY c.status;

-- 3. 签署/执行中合同明细缺少 product_id 的合同编号聚合清单（不含客户正文）
SELECT 
  c.id AS contract_id,
  c.contract_no,
  c.status AS contract_status,
  COUNT(ci.id) AS total_items,
  SUM(CASE WHEN ci.product_id IS NULL THEN 1 ELSE 0 END) AS items_missing_product_id
FROM contract c
JOIN contract_item ci ON ci.contract_id = c.id
WHERE c.status IN ('signed', 'performing')
GROUP BY c.id, c.contract_no, c.status
HAVING items_missing_product_id > 0
ORDER BY c.contract_no;

-- 4. 客户设备占位与序列号现状
SELECT 
  COUNT(*) AS total_assets,
  SUM(CASE WHEN serial_no IS NULL OR TRIM(serial_no) = '' THEN 1 ELSE 0 END) AS assets_missing_serial_no,
  SUM(CASE WHEN serial_no IS NOT NULL AND TRIM(serial_no) != '' THEN 1 ELSE 0 END) AS assets_with_serial_no,
  SUM(CASE WHEN lifecycle_status = 'planned' THEN 1 ELSE 0 END) AS planned_assets,
  SUM(CASE WHEN lifecycle_status != 'planned' THEN 1 ELSE 0 END) AS non_planned_assets
FROM asset;

-- 5. 序列号唯一性冲突探针（检查现有已录入序列号是否存在品牌+序列号重复）
SELECT 
  brand,
  UPPER(TRIM(serial_no)) AS normalized_serial,
  COUNT(*) AS occurrence_count
FROM asset
WHERE serial_no IS NOT NULL AND TRIM(serial_no) != ''
GROUP BY brand, UPPER(TRIM(serial_no))
HAVING COUNT(*) > 1;

-- 6. 历史旧发货记录（contract_shipment）完整性核对
SELECT 
  COUNT(*) AS total_legacy_shipments,
  SUM(CASE WHEN archived_at IS NULL THEN 1 ELSE 0 END) AS active_shipments,
  SUM(CASE WHEN archived_at IS NOT NULL THEN 1 ELSE 0 END) AS archived_shipments,
  SUM(CASE WHEN shipped_at IS NULL OR TRIM(shipped_at) = '' THEN 1 ELSE 0 END) AS missing_shipped_at,
  SUM(CASE WHEN tracking_no IS NULL OR TRIM(tracking_no) = '' THEN 1 ELSE 0 END) AS missing_tracking_no,
  SUM(CASE WHEN recipient_address IS NULL OR TRIM(recipient_address) = '' THEN 1 ELSE 0 END) AS missing_recipient_address
FROM contract_shipment;

-- 7. 存在多次发货的合同统计（验证一对多交付头支持）
SELECT 
  contract_id,
  COUNT(*) AS shipment_count
FROM contract_shipment
WHERE archived_at IS NULL
GROUP BY contract_id
HAVING COUNT(*) > 1;
