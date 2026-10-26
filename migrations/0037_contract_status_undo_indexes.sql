-- Keep the existing U01 indexes; cover the additional explicitly approved contract actions.
CREATE UNIQUE INDEX idx_contract_status_undo_source ON audit_log(json_extract(after_json,'$._audit.sourceAuditLogId'))
WHERE action IN ('contract.undo_complete','contract.undo_start_performance','contract.undo_cancel','contract.undo_sign')
  AND entity_type='contract' AND json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1;
CREATE UNIQUE INDEX idx_contract_status_undo_key ON audit_log(json_extract(after_json,'$._audit.idempotency.key'))
WHERE action IN ('contract.undo_complete','contract.undo_start_performance','contract.undo_cancel','contract.undo_sign')
  AND entity_type='contract' AND json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1;
