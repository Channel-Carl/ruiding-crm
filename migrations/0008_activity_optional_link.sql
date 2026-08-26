-- Allow follow-up records without business links; drop meaningful-progress DB guard (service enforces).
CREATE TABLE activity_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN (
    'phone',
    'wechat',
    'email',
    'visit',
    'demo',
    'proposal',
    'meeting',
    'tender',
    'contract',
    'delivery',
    'service',
    'note'
  )),
  occurred_at TEXT NOT NULL,
  organization_unit_id INTEGER REFERENCES organization_unit (id) ON DELETE RESTRICT,
  contact_id INTEGER REFERENCES contact (id) ON DELETE RESTRICT,
  research_project_id INTEGER REFERENCES research_project (id) ON DELETE RESTRICT,
  procurement_need_id INTEGER REFERENCES procurement_need (id) ON DELETE RESTRICT,
  opportunity_id INTEGER REFERENCES opportunity (id) ON DELETE RESTRICT,
  subject TEXT NOT NULL,
  content TEXT NOT NULL,
  outcome TEXT,
  is_meaningful_progress INTEGER NOT NULL DEFAULT 0 CHECK (is_meaningful_progress IN (0, 1)),
  created_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT
);

INSERT INTO activity_new (
  id, type, occurred_at, organization_unit_id, contact_id, research_project_id,
  procurement_need_id, opportunity_id, subject, content, outcome, is_meaningful_progress,
  created_by_account_id, row_version, created_at, updated_at, archived_at, archived_by_account_id
)
SELECT
  id, type, occurred_at, organization_unit_id, contact_id, research_project_id,
  procurement_need_id, opportunity_id, subject, content, outcome, is_meaningful_progress,
  created_by_account_id, row_version, created_at, updated_at, archived_at, archived_by_account_id
FROM activity
ORDER BY id;

DROP TABLE activity;
ALTER TABLE activity_new RENAME TO activity;

CREATE INDEX idx_activity_opportunity ON activity (opportunity_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_org ON activity (organization_unit_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_contact ON activity (contact_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_project ON activity (research_project_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_need ON activity (procurement_need_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_creator ON activity (created_by_account_id, occurred_at DESC);

INSERT INTO sqlite_sequence (name, seq)
SELECT 'activity', COALESCE((SELECT MAX(id) FROM activity), 0)
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'activity');
UPDATE sqlite_sequence
   SET seq = CASE
     WHEN seq < COALESCE((SELECT MAX(id) FROM activity), 0)
     THEN COALESCE((SELECT MAX(id) FROM activity), 0)
     ELSE seq
   END
 WHERE name = 'activity';
