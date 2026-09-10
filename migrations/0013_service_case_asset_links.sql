-- A service case can cover multiple assets while service_case.asset_id remains
-- the backwards-compatible primary asset.
CREATE TABLE service_case_asset (
  service_case_id INTEGER NOT NULL REFERENCES service_case (id) ON DELETE RESTRICT,
  asset_id INTEGER NOT NULL REFERENCES asset (id) ON DELETE RESTRICT,
  seq_no INTEGER NOT NULL CHECK (seq_no > 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY (service_case_id, asset_id)
);

CREATE UNIQUE INDEX uq_service_case_asset_seq
  ON service_case_asset (service_case_id, seq_no);
CREATE INDEX idx_service_case_asset_asset
  ON service_case_asset (asset_id, service_case_id);

INSERT INTO service_case_asset (service_case_id, asset_id, seq_no, created_at)
SELECT id, asset_id, 1, created_at
FROM service_case;
