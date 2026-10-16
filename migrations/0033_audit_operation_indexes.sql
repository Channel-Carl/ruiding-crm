-- Operation links are stored in additive audit JSON metadata. Historical rows remain unchanged.
CREATE INDEX idx_audit_operation ON audit_log(json_extract(after_json,'$._audit.operationId'),id DESC)
 WHERE json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1;
CREATE INDEX idx_audit_cause ON audit_log(json_extract(after_json,'$._audit.causedByOperationId'),id DESC)
 WHERE json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1;
CREATE INDEX idx_audit_source_operation ON audit_log(json_extract(after_json,'$._audit.sourceOperationId'),id DESC)
 WHERE json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1;
CREATE INDEX idx_audit_source_log ON audit_log(json_extract(after_json,'$._audit.sourceAuditLogId'),id DESC)
 WHERE json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1;
