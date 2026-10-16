-- Fixed once per environment, before this application enables U01. Include the identity high-water
-- mark so deleting the last historical contract cannot move an old identity into the new range.
INSERT INTO system_setting(key,value_json,description,updated_by_account_id,updated_at)
SELECT 'contract.undo_complete_boundary',
  json_object('maxContractId',MAX(COALESCE((SELECT MAX(id) FROM contract),0),COALESCE((SELECT seq FROM sqlite_sequence WHERE name='contract'),0)),
    'enabledAt',strftime('%Y-%m-%dT%H:%M:%fZ','now'),'initializedBy','migration.0034'),
  '合同撤销完成固定边界',a.id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM account a WHERE a.is_admin=1 AND a.is_active=1
  AND NOT EXISTS(SELECT 1 FROM system_setting WHERE key='contract.undo_complete_boundary')
ORDER BY a.id LIMIT 1;

-- A new empty environment has no accounts yet; setup.admin initializes the same setting atomically.
INSERT INTO audit_log(account_id,action,entity_type,entity_id,before_json,after_json,reason,request_id,ip_hash,created_at)
SELECT NULL,'contract.undo_boundary.initialize','system_setting',NULL,NULL,
  json_object('key',s.key,'boundary',json(s.value_json),'_audit',json_object(
    'schemaVersion',1,'operationId','migration.0034.contract-undo-boundary',
    'actor',json_object('kind','system'),'requestId','migration.0034',
    'primaryEntity',json_object('entityType','system_setting','entityId',NULL),'outcome','success')),
  '环境首次启用固定合同边界','migration.0034',NULL,s.updated_at
FROM system_setting s WHERE s.key='contract.undo_complete_boundary' AND changes()=1;

CREATE UNIQUE INDEX idx_contract_undo_source ON audit_log(json_extract(after_json,'$._audit.sourceAuditLogId'))
WHERE action='contract.undo_complete' AND entity_type='contract'
  AND json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1;
CREATE UNIQUE INDEX idx_contract_undo_key ON audit_log(json_extract(after_json,'$._audit.idempotency.key'))
WHERE action='contract.undo_complete' AND entity_type='contract'
  AND json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1;
