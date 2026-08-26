-- Slice 06: unify research projects / procurement needs into opportunity.
-- User approved dropping research_project / research_project_topic /
-- procurement_need / procurement_need_topic (2026-08-25). 0001-0008 untouched.
--
-- Order:
--   1. temp map table
--   2. enrich opportunities that already point at a need
--   3. create opportunities for needs that have none
--   4. reconcile tracking status with won/lost constraints
--   5. fill map, translate activity/task links
--   6. widen entity_merge_map type CHECK and record need -> opportunity merges
--   7. rebuild opportunity without procurement_need_id (+ new columns)
--   8. rebuild activity / task without legacy columns
--   9. drop the four legacy tables
--
-- D1 `migrations apply` runs the whole file as one batch; disable FK checks up front.

PRAGMA foreign_keys=OFF;

CREATE TABLE tmp_need_opp_map (
  need_id INTEGER NOT NULL,
  opportunity_id INTEGER NOT NULL,
  PRIMARY KEY (need_id)
);

-- New unified columns land on the existing table first, so the data backfill
-- below can write them before the final rebuild drops procurement_need_id.
ALTER TABLE opportunity ADD COLUMN primary_contact_id INTEGER REFERENCES contact (id) ON DELETE SET NULL;
ALTER TABLE opportunity ADD COLUMN project_name TEXT;
ALTER TABLE opportunity ADD COLUMN project_code TEXT;
ALTER TABLE opportunity ADD COLUMN funding_source TEXT;
ALTER TABLE opportunity ADD COLUMN source_label TEXT;

-- 2. Enrich existing opportunities from their linked need.
UPDATE opportunity SET
  primary_contact_id = n.primary_contact_id,
  project_name = p.name,
  project_code = p.project_code,
  funding_source = p.funding_source
FROM procurement_need n
LEFT JOIN research_project p ON p.id = n.research_project_id
WHERE n.id = opportunity.procurement_need_id;

UPDATE opportunity SET current_blocker = TRIM(n.current_blocker)
FROM procurement_need n
WHERE n.id = opportunity.procurement_need_id
  AND n.current_blocker IS NOT NULL AND TRIM(n.current_blocker) <> '';

UPDATE opportunity SET amount_cents = n.budget_cents
FROM procurement_need n
WHERE n.id = opportunity.procurement_need_id
  AND opportunity.amount_cents = 0 AND n.budget_cents IS NOT NULL;

UPDATE opportunity SET expected_close_date = n.expected_purchase_date
FROM procurement_need n
WHERE n.id = opportunity.procurement_need_id
  AND opportunity.expected_close_date IS NULL AND n.expected_purchase_date IS NOT NULL;

UPDATE opportunity SET
  source = CASE TRIM(n.budget_source)
    WHEN '展会' THEN 'exhibition'
    WHEN '转介绍' THEN 'referral'
    WHEN '主动开发' THEN 'outbound'
    WHEN '老客户' THEN 'existing_customer'
    WHEN '官网' THEN 'website'
    ELSE 'other'
  END,
  source_label = CASE
    WHEN TRIM(n.budget_source) IN ('展会', '转介绍', '主动开发', '老客户', '官网') THEN NULL
    ELSE TRIM(n.budget_source)
  END
FROM procurement_need n
WHERE n.id = opportunity.procurement_need_id
  AND n.budget_source IS NOT NULL AND TRIM(n.budget_source) <> '';

-- 3. Needs without any opportunity become opportunities (stage='lead').
INSERT INTO opportunity (
  procurement_need_id, organization_unit_id, primary_contact_id, title, owner_account_id,
  status, stage, amount_cents, expected_close_date, win_probability, parameter_influence,
  current_blocker, project_name, project_code, funding_source, source, source_label,
  won_date, lost_date, lost_reason, created_at, updated_at
)
SELECT
  n.id, n.organization_unit_id, n.primary_contact_id, n.title, n.owner_account_id,
  CASE
    WHEN n.status = 'fulfilled' AND n.fulfillment_result = 'our_win' THEN 'won'
    WHEN n.status = 'fulfilled' OR n.status = 'cancelled' THEN 'lost'
    ELSE 'open'
  END,
  'lead',
  COALESCE(n.budget_cents, 0),
  n.expected_purchase_date,
  5,
  'none',
  NULLIF(TRIM(IFNULL(n.current_blocker, '')), ''),
  p.name, p.project_code, p.funding_source,
  CASE TRIM(IFNULL(n.budget_source, ''))
    WHEN '' THEN 'other'
    WHEN '展会' THEN 'exhibition'
    WHEN '转介绍' THEN 'referral'
    WHEN '主动开发' THEN 'outbound'
    WHEN '老客户' THEN 'existing_customer'
    WHEN '官网' THEN 'website'
    ELSE 'other'
  END,
  CASE
    WHEN TRIM(IFNULL(n.budget_source, '')) IN ('', '展会', '转介绍', '主动开发', '老客户', '官网') THEN NULL
    ELSE TRIM(n.budget_source)
  END,
  CASE
    WHEN n.status = 'fulfilled' AND n.fulfillment_result = 'our_win'
      THEN COALESCE(n.fulfilled_date, DATE('now', '+8 hours'))
  END,
  CASE
    WHEN (n.status = 'fulfilled' AND IFNULL(n.fulfillment_result, '') <> 'our_win') OR n.status = 'cancelled'
      THEN COALESCE(n.fulfilled_date, DATE('now', '+8 hours'))
  END,
  CASE
    WHEN (n.status = 'fulfilled' AND IFNULL(n.fulfillment_result, '') <> 'our_win') OR n.status = 'cancelled'
      THEN 'other'
  END,
  n.created_at, n.updated_at
FROM procurement_need n
LEFT JOIN research_project p ON p.id = n.research_project_id
WHERE NOT EXISTS (SELECT 1 FROM opportunity o WHERE o.procurement_need_id = n.id);

-- 4. Reconcile tracking status labels with the won/lost field-combination CHECKs.
UPDATE opportunity SET
  status = 'won',
  won_date = COALESCE(won_date, DATE('now', '+8 hours')),
  lost_date = NULL, lost_reason = NULL, hold_reason = NULL, resume_date = NULL
WHERE status <> 'won' AND TRIM(IFNULL(current_blocker, '')) = '已成交';

UPDATE opportunity SET
  status = 'lost',
  lost_date = COALESCE(lost_date, DATE('now', '+8 hours')),
  lost_reason = COALESCE(lost_reason, 'other'),
  won_date = NULL, hold_reason = NULL, resume_date = NULL
WHERE status <> 'lost' AND TRIM(IFNULL(current_blocker, '')) = '丢单';

-- 5. Fill the map and translate activity/task links before columns disappear.
INSERT INTO tmp_need_opp_map (need_id, opportunity_id)
SELECT o.procurement_need_id, MIN(o.id)
FROM opportunity o
WHERE o.procurement_need_id IS NOT NULL
GROUP BY o.procurement_need_id;

UPDATE activity SET opportunity_id = (
  SELECT m.opportunity_id FROM tmp_need_opp_map m WHERE m.need_id = activity.procurement_need_id
)
WHERE activity.opportunity_id IS NULL
  AND activity.procurement_need_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM tmp_need_opp_map m2 WHERE m2.need_id = activity.procurement_need_id);

-- Activities tied only to a project: attach when it maps to exactly one opportunity.
UPDATE activity SET opportunity_id = (
  SELECT MIN(m.opportunity_id)
  FROM tmp_need_opp_map m
  JOIN procurement_need n ON n.id = m.need_id
  WHERE n.research_project_id = activity.research_project_id
  HAVING COUNT(DISTINCT m.opportunity_id) = 1
)
WHERE activity.opportunity_id IS NULL
  AND activity.procurement_need_id IS NULL
  AND activity.research_project_id IS NOT NULL;

UPDATE activity SET organization_unit_id = (
  SELECT p.organization_unit_id FROM research_project p WHERE p.id = activity.research_project_id
)
WHERE activity.organization_unit_id IS NULL AND activity.research_project_id IS NOT NULL;

UPDATE task SET opportunity_id = (
  SELECT m.opportunity_id FROM tmp_need_opp_map m WHERE m.need_id = task.procurement_need_id
)
WHERE task.opportunity_id IS NULL
  AND task.procurement_need_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM tmp_need_opp_map m2 WHERE m2.need_id = task.procurement_need_id);

-- 6. entity_merge_map: allow procurement_need entries, then record old URLs.
CREATE TABLE entity_merge_map_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('organization_unit', 'contact', 'asset', 'procurement_need')),
  source_id INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  merged_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  merged_at TEXT NOT NULL
);

INSERT INTO entity_merge_map_new (id, entity_type, source_id, target_id, reason, merged_by_account_id, merged_at)
SELECT id, entity_type, source_id, target_id, reason, merged_by_account_id, merged_at
FROM entity_merge_map
ORDER BY id;

DROP TABLE entity_merge_map;
ALTER TABLE entity_merge_map_new RENAME TO entity_merge_map;

CREATE UNIQUE INDEX uq_entity_merge_source ON entity_merge_map (entity_type, source_id);

INSERT INTO sqlite_sequence (name, seq)
SELECT 'entity_merge_map', COALESCE((SELECT MAX(id) FROM entity_merge_map), 0)
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'entity_merge_map');
UPDATE sqlite_sequence
   SET seq = CASE
     WHEN seq < COALESCE((SELECT MAX(id) FROM entity_merge_map), 0)
     THEN COALESCE((SELECT MAX(id) FROM entity_merge_map), 0)
     ELSE seq
   END
 WHERE name = 'entity_merge_map';

INSERT INTO entity_merge_map (entity_type, source_id, target_id, reason, merged_by_account_id, merged_at)
SELECT 'procurement_need', m.need_id, m.opportunity_id,
       'slice-06 销售机会合一：采购需求并入销售机会',
       (SELECT MIN(id) FROM account),
       strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
FROM tmp_need_opp_map m;

-- 7. Rebuild opportunity without procurement_need_id, with unified fields.
CREATE TABLE opportunity_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  previous_opportunity_id INTEGER REFERENCES opportunity (id) ON DELETE RESTRICT,
  organization_unit_id INTEGER NOT NULL REFERENCES organization_unit (id) ON DELETE RESTRICT,
  primary_contact_id INTEGER REFERENCES contact (id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  owner_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'on_hold', 'won', 'lost')),
  stage TEXT NOT NULL DEFAULT 'lead' CHECK (stage IN (
    'lead',
    'need_confirmed',
    'project_formed',
    'budget_confirmed',
    'solution_proposed',
    'spec_aligned',
    'procurement',
    'commercial'
  )),
  amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  amount_override_reason TEXT,
  expected_close_date TEXT,
  win_probability INTEGER NOT NULL CHECK (win_probability BETWEEN 0 AND 100),
  probability_override_reason TEXT,
  parameter_influence TEXT NOT NULL DEFAULT 'none' CHECK (parameter_influence IN (
    'none', 'discussing', 'partially_adopted', 'strongly_aligned', 'confirmed'
  )),
  current_blocker TEXT,
  next_action_summary TEXT,
  next_action_due_date TEXT,
  last_meaningful_activity_at TEXT,
  won_date TEXT,
  lost_date TEXT,
  lost_reason TEXT CHECK (lost_reason IN (
    'no_budget',
    'project_cancelled',
    'competitor',
    'technical_mismatch',
    'price',
    'relationship',
    'timing',
    'other'
  )),
  hold_reason TEXT,
  resume_date TEXT,
  project_name TEXT,
  project_code TEXT,
  funding_source TEXT,
  source_label TEXT,
  source TEXT NOT NULL CHECK (source IN (
    'exhibition', 'referral', 'outbound', 'existing_customer', 'website', 'other'
  )),
  remark TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  CHECK (
    CASE status
      WHEN 'won' THEN
        won_date IS NOT NULL
        AND lost_date IS NULL AND lost_reason IS NULL
        AND hold_reason IS NULL AND resume_date IS NULL
      WHEN 'lost' THEN
        lost_date IS NOT NULL AND lost_reason IS NOT NULL
        AND won_date IS NULL
        AND hold_reason IS NULL AND resume_date IS NULL
      WHEN 'on_hold' THEN
        hold_reason IS NOT NULL
        AND won_date IS NULL AND lost_date IS NULL AND lost_reason IS NULL
      ELSE
        won_date IS NULL AND lost_date IS NULL AND lost_reason IS NULL
        AND hold_reason IS NULL AND resume_date IS NULL
    END
  ),
  CHECK (previous_opportunity_id IS NULL OR previous_opportunity_id != id)
);

INSERT INTO opportunity_new (
  id, previous_opportunity_id, organization_unit_id, primary_contact_id, title,
  owner_account_id, status, stage, amount_cents, amount_override_reason,
  expected_close_date, win_probability, probability_override_reason, parameter_influence,
  current_blocker, next_action_summary, next_action_due_date, last_meaningful_activity_at,
  won_date, lost_date, lost_reason, hold_reason, resume_date,
  project_name, project_code, funding_source, source_label, source, remark,
  row_version, created_at, updated_at, archived_at, archived_by_account_id
)
SELECT
  id, previous_opportunity_id, organization_unit_id, primary_contact_id, title,
  owner_account_id, status, stage, amount_cents, amount_override_reason,
  expected_close_date, win_probability, probability_override_reason, parameter_influence,
  current_blocker, next_action_summary, next_action_due_date, last_meaningful_activity_at,
  won_date, lost_date, lost_reason, hold_reason, resume_date,
  project_name, project_code, funding_source, source_label, source, remark,
  row_version, created_at, updated_at, archived_at, archived_by_account_id
FROM opportunity
ORDER BY id;

DROP TABLE opportunity;
ALTER TABLE opportunity_new RENAME TO opportunity;

CREATE INDEX idx_opp_pipeline ON opportunity (status, stage, expected_close_date, id);
CREATE INDEX idx_opp_owner_pipeline ON opportunity (owner_account_id, status, stage, expected_close_date);
CREATE INDEX idx_opp_org_active ON opportunity (organization_unit_id, status, archived_at);
CREATE INDEX idx_opp_primary_contact ON opportunity (primary_contact_id);
CREATE INDEX idx_opp_stale ON opportunity (owner_account_id, stage, last_meaningful_activity_at)
  WHERE archived_at IS NULL AND status = 'open';
CREATE INDEX idx_opp_next_action ON opportunity (owner_account_id, next_action_due_date)
  WHERE archived_at IS NULL AND status = 'open';

INSERT INTO sqlite_sequence (name, seq)
SELECT 'opportunity', COALESCE((SELECT MAX(id) FROM opportunity), 0)
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'opportunity');
UPDATE sqlite_sequence
   SET seq = CASE
     WHEN seq < COALESCE((SELECT MAX(id) FROM opportunity), 0)
     THEN COALESCE((SELECT MAX(id) FROM opportunity), 0)
     ELSE seq
   END
 WHERE name = 'opportunity';

-- 8. Rebuild activity without research_project_id / procurement_need_id.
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
  id, type, occurred_at, organization_unit_id, contact_id, opportunity_id,
  subject, content, outcome, is_meaningful_progress, created_by_account_id,
  row_version, created_at, updated_at, archived_at, archived_by_account_id
)
SELECT
  id, type, occurred_at, organization_unit_id, contact_id, opportunity_id,
  subject, content, outcome, is_meaningful_progress, created_by_account_id,
  row_version, created_at, updated_at, archived_at, archived_by_account_id
FROM activity
ORDER BY id;

DROP TABLE activity;
ALTER TABLE activity_new RENAME TO activity;

CREATE INDEX idx_activity_opportunity ON activity (opportunity_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_org ON activity (organization_unit_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_contact ON activity (contact_id, occurred_at DESC, id DESC);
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

-- Rebuild task without procurement_need_id (keeps parent_task_id from 0006).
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
  organization_unit_id, contact_id, opportunity_id, service_case_id,
  source_activity_id, parent_task_id, created_by_account_id, row_version, created_at,
  updated_at, archived_at, archived_by_account_id
)
SELECT
  id, title, description, assignee_account_id, due_at, priority, status, completed_at,
  organization_unit_id, contact_id, opportunity_id, service_case_id,
  source_activity_id, parent_task_id, created_by_account_id, row_version, created_at,
  updated_at, archived_at, archived_by_account_id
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

-- 9. Drop legacy tables (children first), then the scratch map.
DROP TABLE procurement_need_topic;
DROP TABLE research_project_topic;
DROP TABLE procurement_need;
DROP TABLE research_project;
DROP TABLE tmp_need_opp_map;

PRAGMA foreign_keys=ON;
