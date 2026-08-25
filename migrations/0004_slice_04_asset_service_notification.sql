-- Slice 4 asset/service/notification schema.
-- Tables: job_run, asset, asset_history, service_case, service_action,
-- service_part, notification, plus task rebuild to add service_case_id.

CREATE TABLE job_run (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_name TEXT NOT NULL,
  scheduled_for TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'success', 'partial', 'failed')),
  processed_count INTEGER NOT NULL DEFAULT 0 CHECK (processed_count >= 0),
  created_count INTEGER NOT NULL DEFAULT 0 CHECK (created_count >= 0),
  resolved_count INTEGER NOT NULL DEFAULT 0 CHECK (resolved_count >= 0),
  failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  error_summary TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE UNIQUE INDEX uq_job_run_scheduled ON job_run (job_name, scheduled_for);
CREATE INDEX idx_job_run_started ON job_run (started_at DESC);

CREATE TABLE asset (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_type TEXT NOT NULL CHECK (source_type IN ('our_contract', 'competitor', 'customer_reported', 'unknown')),
  contract_item_id INTEGER REFERENCES contract_item (id) ON DELETE RESTRICT,
  product_id INTEGER REFERENCES product (id) ON DELETE RESTRICT,
  brand TEXT NOT NULL,
  brand_normalized TEXT NOT NULL,
  model TEXT NOT NULL,
  model_normalized TEXT NOT NULL,
  serial_no TEXT,
  serial_no_normalized TEXT,
  owner_organization_unit_id INTEGER NOT NULL REFERENCES organization_unit (id) ON DELETE RESTRICT,
  installed_organization_unit_id INTEGER NOT NULL REFERENCES organization_unit (id) ON DELETE RESTRICT,
  custodian_contact_id INTEGER REFERENCES contact (id) ON DELETE SET NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  purchase_date TEXT,
  delivery_date TEXT,
  install_date TEXT,
  acceptance_date TEXT,
  warranty_start_date TEXT,
  warranty_until TEXT,
  lifecycle_status TEXT NOT NULL DEFAULT 'active' CHECK (lifecycle_status IN (
    'planned', 'delivering', 'installing', 'active', 'repairing', 'idle', 'transferred', 'retired'
  )),
  service_owner_account_id INTEGER REFERENCES account (id) ON DELETE SET NULL,
  last_service_date TEXT,
  next_service_due_date TEXT,
  condition_note TEXT,
  remark TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  CHECK (source_type != 'our_contract' OR contract_item_id IS NOT NULL),
  CHECK (serial_no_normalized IS NULL OR quantity = 1),
  CHECK (warranty_until IS NULL OR warranty_start_date IS NOT NULL),
  CHECK (warranty_until IS NULL OR warranty_until >= warranty_start_date)
);

CREATE UNIQUE INDEX uq_asset_serial ON asset (brand_normalized, serial_no_normalized)
  WHERE serial_no_normalized IS NOT NULL AND archived_at IS NULL;
CREATE INDEX idx_asset_installed_org ON asset (installed_organization_unit_id, lifecycle_status, archived_at);
CREATE INDEX idx_asset_owner_org ON asset (owner_organization_unit_id, lifecycle_status, archived_at);
CREATE INDEX idx_asset_product ON asset (product_id, lifecycle_status, archived_at);
CREATE INDEX idx_asset_warranty ON asset (warranty_until, service_owner_account_id)
  WHERE archived_at IS NULL AND warranty_until IS NOT NULL AND lifecycle_status != 'retired';
CREATE INDEX idx_asset_service_due ON asset (next_service_due_date, service_owner_account_id)
  WHERE archived_at IS NULL AND next_service_due_date IS NOT NULL;

CREATE TABLE asset_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id INTEGER NOT NULL REFERENCES asset (id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'created', 'delivery', 'installation', 'acceptance', 'transfer',
    'status_change', 'service_summary', 'retirement', 'correction'
  )),
  event_date TEXT NOT NULL,
  from_organization_unit_id INTEGER REFERENCES organization_unit (id) ON DELETE RESTRICT,
  to_organization_unit_id INTEGER REFERENCES organization_unit (id) ON DELETE RESTRICT,
  from_status TEXT,
  to_status TEXT,
  description TEXT NOT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_asset_history_asset ON asset_history (asset_id, event_date DESC, id DESC);

CREATE TABLE service_case (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_no TEXT NOT NULL
    CHECK (length(case_no) = 11 AND case_no LIKE 'SV%'
           AND typeof(case_no) = 'text'
           AND substr(case_no, 3, 9) GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
  asset_id INTEGER NOT NULL REFERENCES asset (id) ON DELETE RESTRICT,
  related_case_id INTEGER REFERENCES service_case (id) ON DELETE RESTRICT,
  reported_by_contact_id INTEGER REFERENCES contact (id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN (
    'repair', 'maintenance', 'calibration', 'consumable', 'installation', 'training', 'inspection', 'other'
  )),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN (
    'new', 'diagnosing', 'waiting_customer', 'waiting_part', 'scheduled',
    'in_progress', 'resolved', 'closed', 'cancelled'
  )),
  subject TEXT NOT NULL,
  problem_description TEXT NOT NULL,
  owner_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  reported_at TEXT NOT NULL,
  scheduled_at TEXT,
  resolved_at TEXT,
  closed_at TEXT,
  charge_type TEXT NOT NULL DEFAULT 'undecided' CHECK (charge_type IN ('warranty', 'paid', 'free_service', 'undecided')),
  estimated_fee_cents INTEGER CHECK (estimated_fee_cents >= 0),
  actual_fee_cents INTEGER CHECK (actual_fee_cents >= 0),
  resolution TEXT,
  cancel_reason TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  CHECK (related_case_id IS NULL OR related_case_id != id),
  CHECK (
    CASE status
      WHEN 'resolved' THEN resolved_at IS NOT NULL AND resolution IS NOT NULL AND closed_at IS NULL
      WHEN 'closed' THEN resolved_at IS NOT NULL AND closed_at IS NOT NULL AND resolution IS NOT NULL
      WHEN 'cancelled' THEN cancel_reason IS NOT NULL
      ELSE closed_at IS NULL
    END
  )
);

CREATE UNIQUE INDEX uq_service_case_no ON service_case (case_no);
CREATE INDEX idx_case_asset ON service_case (asset_id, reported_at DESC, id DESC);
CREATE INDEX idx_case_open_owner ON service_case (owner_account_id, status, priority, reported_at)
  WHERE archived_at IS NULL AND status NOT IN ('closed', 'cancelled');
CREATE INDEX idx_case_schedule ON service_case (owner_account_id, scheduled_at)
  WHERE archived_at IS NULL AND scheduled_at IS NOT NULL AND status NOT IN ('closed', 'cancelled');

CREATE TABLE service_action (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_case_id INTEGER NOT NULL REFERENCES service_case (id) ON DELETE RESTRICT,
  action_at TEXT NOT NULL,
  handler_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  action_type TEXT NOT NULL CHECK (action_type IN (
    'diagnosis', 'communication', 'onsite', 'remote', 'repair', 'calibration', 'training', 'shipment', 'note', 'other'
  )),
  description TEXT NOT NULL,
  result TEXT,
  next_action TEXT,
  voided_at TEXT,
  voided_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  void_reason TEXT,
  created_at TEXT NOT NULL,
  CHECK (
    (voided_at IS NULL AND voided_by_account_id IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND voided_by_account_id IS NOT NULL AND void_reason IS NOT NULL)
  )
);

CREATE INDEX idx_service_action_case ON service_action (service_case_id, action_at DESC, id DESC);

CREATE TABLE service_part (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_case_id INTEGER NOT NULL REFERENCES service_case (id) ON DELETE RESTRICT,
  product_id INTEGER REFERENCES product (id) ON DELETE RESTRICT,
  part_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_cents >= 0),
  amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  remark TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (amount_cents = quantity * unit_price_cents)
);

CREATE INDEX idx_service_part_case ON service_part (service_case_id, id);

-- task rebuild per approved two-phase plan (master plan §5.1):
-- legacy rows copied verbatim with service_case_id = NULL; autoincrement sequence preserved.
CREATE TABLE task_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  assignee_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  due_at TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'cancelled')),
  completed_at TEXT,
  organization_unit_id INTEGER REFERENCES organization_unit (id) ON DELETE RESTRICT,
  contact_id INTEGER REFERENCES contact (id) ON DELETE RESTRICT,
  procurement_need_id INTEGER REFERENCES procurement_need (id) ON DELETE RESTRICT,
  opportunity_id INTEGER REFERENCES opportunity (id) ON DELETE RESTRICT,
  service_case_id INTEGER REFERENCES service_case (id) ON DELETE RESTRICT,
  source_activity_id INTEGER REFERENCES activity (id) ON DELETE SET NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  CHECK (
    organization_unit_id IS NOT NULL
    OR contact_id IS NOT NULL
    OR procurement_need_id IS NOT NULL
    OR opportunity_id IS NOT NULL
    OR service_case_id IS NOT NULL
  ),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);

INSERT INTO task_new (
  id, title, description, assignee_account_id, due_at, priority, status, completed_at,
  organization_unit_id, contact_id, procurement_need_id, opportunity_id, service_case_id,
  source_activity_id, created_by_account_id, row_version, created_at, updated_at,
  archived_at, archived_by_account_id
)
SELECT id, title, description, assignee_account_id, due_at, priority, status, completed_at,
       organization_unit_id, contact_id, procurement_need_id, opportunity_id, NULL,
       source_activity_id, created_by_account_id, row_version, created_at, updated_at,
       archived_at, archived_by_account_id
FROM task ORDER BY id;

DROP TABLE task;
ALTER TABLE task_new RENAME TO task;

CREATE INDEX idx_task_assignee_open ON task (assignee_account_id, due_at, priority, id)
  WHERE archived_at IS NULL AND status = 'pending';
CREATE INDEX idx_task_opportunity ON task (opportunity_id, status, due_at);
CREATE INDEX idx_task_service ON task (service_case_id, status, due_at);

-- Keep AUTOINCREMENT above the copied max id after DROP/RENAME.
INSERT INTO sqlite_sequence (name, seq)
SELECT 'task', COALESCE((SELECT MAX(id) FROM task), 0)
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'task');
UPDATE sqlite_sequence
   SET seq = CASE
     WHEN seq < COALESCE((SELECT MAX(id) FROM task), 0)
     THEN COALESCE((SELECT MAX(id) FROM task), 0)
     ELSE seq
   END
 WHERE name = 'task';

CREATE TABLE notification (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN (
    'warranty_expiry', 'payment_overdue', 'task_due', 'opportunity_stale',
    'opportunity_no_next_action', 'service_schedule', 'system'
  )),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN (
    'asset', 'payment_installment', 'task', 'opportunity', 'service_case', 'system'
  )),
  entity_id INTEGER,
  dedup_key TEXT NOT NULL,
  remind_at TEXT NOT NULL,
  read_at TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  CHECK (entity_type = 'system' OR entity_id IS NOT NULL)
);

CREATE UNIQUE INDEX uq_notification_dedup ON notification (recipient_account_id, dedup_key);
CREATE INDEX idx_notification_unread ON notification (recipient_account_id, remind_at DESC, id DESC)
  WHERE read_at IS NULL AND resolved_at IS NULL;
CREATE INDEX idx_notification_recipient ON notification (recipient_account_id, created_at DESC, id DESC);
CREATE INDEX idx_notification_entity ON notification (entity_type, entity_id);
