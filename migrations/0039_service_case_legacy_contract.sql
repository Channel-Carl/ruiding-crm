-- 无系统合同的历史售后：记录原合同号或补充说明，不生成合同、不参与金额统计。
ALTER TABLE service_case ADD COLUMN legacy_contract_no TEXT;
