-- Optional product defaults; device plans remain independent snapshots.
CREATE TABLE product_maintenance_config (
  product_id INTEGER PRIMARY KEY REFERENCES product(id) ON DELETE RESTRICT,
  items_json TEXT NOT NULL CHECK(json_valid(items_json) AND json_type(items_json)='array' AND json_array_length(items_json)<=20),
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version>=1),
  updated_at TEXT NOT NULL
);
ALTER TABLE asset_maintenance_plan ADD COLUMN source_product_id INTEGER REFERENCES product(id) ON DELETE RESTRICT;
ALTER TABLE asset_maintenance_plan ADD COLUMN source_config_version INTEGER CHECK(source_config_version>=1);
ALTER TABLE asset_maintenance_plan ADD COLUMN source_operation_id TEXT;
CREATE INDEX idx_maintenance_source_operation ON asset_maintenance_plan(source_operation_id) WHERE source_operation_id IS NOT NULL;
CREATE INDEX idx_maintenance_asset_history ON asset_maintenance_plan(asset_id);
