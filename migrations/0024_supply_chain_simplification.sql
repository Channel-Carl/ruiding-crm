-- Migration 0024: 供应链轻量化精简
-- 移除成本核算体系、销售与采购退回、物流批次、受控变更、履约基线与分配事件日志

-- 1. 移除 goods_receipt 对 purchase_logistics_batch 的外键列
ALTER TABLE goods_receipt DROP COLUMN logistics_batch_id;

-- 2. 删除成本核算体系（先子后父）
DROP TABLE IF EXISTS cost_confirmation_event;
DROP TABLE IF EXISTS cost_allocation_entry;
DROP TABLE IF EXISTS cost_allocation_version;
DROP TABLE IF EXISTS cost_component;

-- 3. 删除退回单据体系（先明细后主表）
DROP TABLE IF EXISTS sales_return_item;
DROP TABLE IF EXISTS sales_return;
DROP TABLE IF EXISTS purchase_return_item;
DROP TABLE IF EXISTS purchase_return;

-- 4. 删除采购非核心机制（物流批次与受控变更）
DROP TABLE IF EXISTS purchase_item_change;
DROP TABLE IF EXISTS purchase_logistics_batch;

-- 5. 删除供应分配事件日志与履约基线核对表
DROP TABLE IF EXISTS supply_allocation_event;
DROP TABLE IF EXISTS contract_item_fulfillment_baseline;

-- 6. 清理 supply_cost 权限模块
DELETE FROM account_permission WHERE module = 'supply_cost';
