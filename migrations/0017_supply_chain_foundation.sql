PRAGMA defer_foreign_keys = ON;

-- 1. 重建 account_permission 表，扩展支持 procurement, inventory, delivery, supply_cost 4 个供应链模块
CREATE TABLE account_permission_new (
  account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  module TEXT NOT NULL CHECK (module IN (
    'customer_map','research','opportunity','work','contract','payment',
    'asset','service','dashboard','system',
    'procurement','inventory','delivery','supply_cost'
  )),
  can_view INTEGER NOT NULL DEFAULT 0 CHECK (can_view IN (0, 1)),
  can_edit INTEGER NOT NULL DEFAULT 0 CHECK (can_edit IN (0, 1)),
  can_archive INTEGER NOT NULL DEFAULT 0 CHECK (can_archive IN (0, 1)),
  can_view_contract_amount INTEGER NOT NULL DEFAULT 0 CHECK (can_view_contract_amount IN (0, 1)),
  can_view_actual_contract_amount INTEGER NOT NULL DEFAULT 0 CHECK (can_view_actual_contract_amount IN (0, 1)),
  can_view_contract_buyer INTEGER NOT NULL DEFAULT 0 CHECK (can_view_contract_buyer IN (0, 1)),
  can_view_payment_status INTEGER NOT NULL DEFAULT 0 CHECK (can_view_payment_status IN (0, 1)),
  updated_at TEXT NOT NULL,
  updated_by_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  PRIMARY KEY (account_id, module),
  CHECK ((can_edit = 0 AND can_archive = 0) OR can_view = 1),
  CHECK (
    (can_view_contract_amount = 0 AND can_view_actual_contract_amount = 0 AND can_view_contract_buyer = 0 AND can_view_payment_status = 0)
    OR (module = 'contract' AND can_view = 1)
  )
);

INSERT INTO account_permission_new (
  account_id, module, can_view, can_edit, can_archive,
  can_view_contract_amount, can_view_actual_contract_amount,
  can_view_contract_buyer, can_view_payment_status,
  updated_at, updated_by_account_id
)
SELECT
  account_id, module, can_view, can_edit, can_archive,
  can_view_contract_amount, can_view_actual_contract_amount,
  can_view_contract_buyer, can_view_payment_status,
  updated_at, updated_by_account_id
FROM account_permission;

DROP TABLE account_permission;
ALTER TABLE account_permission_new RENAME TO account_permission;

-- 2. 扩展 product 表：增加供应链库存管理方式、单位与客户设备生成开关（历史产品保持 inventory_mode IS NULL 待配置态）
ALTER TABLE product ADD COLUMN inventory_mode TEXT NULL CHECK (inventory_mode IS NULL OR inventory_mode IN ('serial', 'batch', 'none'));
ALTER TABLE product ADD COLUMN unit TEXT NULL;
ALTER TABLE product ADD COLUMN creates_customer_asset INTEGER NOT NULL DEFAULT 1 CHECK (creates_customer_asset IN (0, 1));

-- 3. 创建 supplier 表（供应商主数据，不设实际物理仓库地址）
CREATE TABLE supplier (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  country_region TEXT NOT NULL DEFAULT 'CN',
  contact_name TEXT NULL,
  contact_phone TEXT NULL,
  contact_email TEXT NULL,
  default_currency TEXT NOT NULL DEFAULT 'CNY' CHECK(default_currency IN ('CNY','USD','EUR','JPY','GBP','CHF','HKD','AUD','CAD','SGD')),
  organization_unit_id INTEGER NULL REFERENCES organization_unit(id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  remark TEXT NULL,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NULL,
  archived_by_account_id INTEGER NULL REFERENCES account(id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_supplier_normalized_name ON supplier(normalized_name);
CREATE INDEX idx_supplier_active ON supplier(is_active) WHERE archived_at IS NULL;
CREATE INDEX idx_supplier_org_unit ON supplier(organization_unit_id);

-- 4. 创建 product_supplier 表（产品与供应商关联关系）
CREATE TABLE product_supplier (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  supplier_id INTEGER NOT NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  supplier_product_code TEXT NULL,
  remark TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_product_supplier ON product_supplier(product_id, supplier_id);
CREATE INDEX idx_product_supplier_supplier ON product_supplier(supplier_id);
