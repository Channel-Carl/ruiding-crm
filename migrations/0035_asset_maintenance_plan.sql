-- Optional per-device consumable/calibration plans. Existing warranty and business states are unchanged.
CREATE TABLE asset_maintenance_plan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id INTEGER NOT NULL REFERENCES asset(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 100),
  kind TEXT NOT NULL CHECK(kind IN ('consumable', 'calibration')),
  interval_months INTEGER CHECK(interval_months BETWEEN 1 AND 240),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
  completed_cycles INTEGER NOT NULL DEFAULT 0 CHECK(completed_cycles BETWEEN 0 AND 1000),
  last_completed_date TEXT,
  followup_status TEXT NOT NULL DEFAULT 'pending' CHECK(followup_status IN ('pending','contacted','deferred','not_needed')),
  followup_note TEXT,
  deferred_until TEXT,
  opportunity_id INTEGER REFERENCES opportunity(id) ON DELETE RESTRICT,
  service_case_id INTEGER REFERENCES service_case(id) ON DELETE RESTRICT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX idx_maintenance_asset ON asset_maintenance_plan(asset_id, id) WHERE archived_at IS NULL;
CREATE INDEX idx_maintenance_active ON asset_maintenance_plan(id) WHERE archived_at IS NULL AND enabled = 1;

-- Rebuild only this leaf table to extend its CHECK; preserve all notification IDs, read/resolved state and indexes.
CREATE TABLE notification_v35 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK(type IN (
    'warranty_expiry','payment_overdue','task_due','opportunity_stale',
    'opportunity_no_next_action','service_schedule','system','maintenance_due'
  )),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK(entity_type IN ('asset','payment_installment','task','opportunity','service_case','system')),
  entity_id INTEGER,
  dedup_key TEXT NOT NULL,
  remind_at TEXT NOT NULL,
  read_at TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  CHECK(entity_type = 'system' OR entity_id IS NOT NULL)
);
INSERT INTO notification_v35 (id, recipient_account_id, type, title, message, entity_type, entity_id,
  dedup_key, remind_at, read_at, resolved_at, created_at)
SELECT id, recipient_account_id, type, title, message, entity_type, entity_id,
  dedup_key, remind_at, read_at, resolved_at, created_at FROM notification;
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name='notification'), 0))
  WHERE name='notification_v35';
DROP TABLE notification;
ALTER TABLE notification_v35 RENAME TO notification;
CREATE UNIQUE INDEX uq_notification_dedup ON notification(recipient_account_id, dedup_key);
CREATE INDEX idx_notification_unread ON notification(recipient_account_id, remind_at DESC, id DESC)
  WHERE read_at IS NULL AND resolved_at IS NULL;
CREATE INDEX idx_notification_recipient ON notification(recipient_account_id, created_at DESC, id DESC);
CREATE INDEX idx_notification_entity ON notification(entity_type, entity_id);
