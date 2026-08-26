-- Allow manual todos without business links; keep parent_task_id from 0006.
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
  parent_task_id INTEGER REFERENCES task (id) ON DELETE RESTRICT,
  created_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);

INSERT INTO task_new (
  id, title, description, assignee_account_id, due_at, priority, status, completed_at,
  organization_unit_id, contact_id, procurement_need_id, opportunity_id, service_case_id,
  source_activity_id, parent_task_id, created_by_account_id, row_version, created_at, updated_at,
  archived_at, archived_by_account_id
)
SELECT
  id, title, description, assignee_account_id, due_at, priority, status, completed_at,
  organization_unit_id, contact_id, procurement_need_id, opportunity_id, service_case_id,
  source_activity_id, parent_task_id, created_by_account_id, row_version, created_at, updated_at,
  archived_at, archived_by_account_id
FROM task
ORDER BY id;

DROP TABLE task;
ALTER TABLE task_new RENAME TO task;

CREATE INDEX idx_task_assignee_open ON task (assignee_account_id, due_at, priority, id)
  WHERE archived_at IS NULL AND status = 'pending';
CREATE INDEX idx_task_opportunity ON task (opportunity_id, status, due_at);
CREATE INDEX idx_task_service ON task (service_case_id, status, due_at);
CREATE INDEX idx_task_parent ON task (parent_task_id, status, due_at, id)
  WHERE archived_at IS NULL AND parent_task_id IS NOT NULL;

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
