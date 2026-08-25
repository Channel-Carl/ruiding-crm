-- Slice 2 sales core schema.
-- Tables: research_project, research_project_topic, procurement_need,
-- procurement_need_topic, opportunity, opportunity_product,
-- opportunity_stakeholder, opportunity_competitor, opportunity_stage_history,
-- activity, task (transitional).
--
-- Transitional task note (approved plan, docs/implementation/00-coding-ai-master-plan.md §5.1):
-- task.service_case_id and idx_task_service are intentionally absent here because
-- service_case is created in slice 4. Slice 4 will rebuild this table in the same
-- migration that creates service_case: create final-structure temp table, copy all
-- legacy rows with explicit column list (id, row_version, timestamps, archive info,
-- business links preserved; service_case_id = NULL), swap table names, restore
-- idx_task_assignee_open / idx_task_opportunity / idx_task_service and keep the
-- autoincrement sequence above the old max id. Row-level checksums before/after and
-- PRAGMA foreign_key_check must pass.

CREATE TABLE research_project (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  organization_unit_id INTEGER NOT NULL REFERENCES organization_unit (id) ON DELETE RESTRICT,
  leader_contact_id INTEGER REFERENCES contact (id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  project_type TEXT NOT NULL CHECK (project_type IN (
    'fund', 'key_laboratory', 'platform', 'research', 'other'
  )),
  funding_source TEXT,
  project_code TEXT,
  status TEXT NOT NULL CHECK (status IN (
    'planning', 'applying', 'approved', 'active', 'completed', 'cancelled'
  )),
  budget_cents INTEGER CHECK (budget_cents >= 0),
  start_date TEXT,
  end_date TEXT,
  owner_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  description TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);

CREATE INDEX idx_project_org_active ON research_project (organization_unit_id, status, archived_at);
CREATE INDEX idx_project_owner_status ON research_project (owner_account_id, status, archived_at);
CREATE INDEX idx_project_code ON research_project (project_code) WHERE project_code IS NOT NULL;

CREATE TABLE research_project_topic (
  research_project_id INTEGER NOT NULL REFERENCES research_project (id) ON DELETE CASCADE,
  research_topic_id INTEGER NOT NULL REFERENCES research_topic (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  PRIMARY KEY (research_project_id, research_topic_id)
);

CREATE INDEX idx_research_project_topic_topic ON research_project_topic (research_topic_id);

CREATE TABLE procurement_need (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  research_project_id INTEGER REFERENCES research_project (id) ON DELETE RESTRICT,
  organization_unit_id INTEGER NOT NULL REFERENCES organization_unit (id) ON DELETE RESTRICT,
  primary_contact_id INTEGER REFERENCES contact (id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  research_purpose TEXT,
  technical_requirements TEXT,
  budget_source TEXT,
  budget_status TEXT NOT NULL DEFAULT 'unknown' CHECK (budget_status IN (
    'unknown', 'applying', 'pending', 'approved', 'available', 'insufficient', 'cancelled'
  )),
  budget_cents INTEGER CHECK (budget_cents >= 0),
  budget_expected_date TEXT,
  expected_purchase_date TEXT,
  procurement_method TEXT NOT NULL DEFAULT 'undecided' CHECK (procurement_method IN (
    'undecided', 'direct', 'inquiry', 'competitive', 'tender', 'other'
  )),
  status TEXT NOT NULL DEFAULT 'identified' CHECK (status IN (
    'identified', 'validating', 'active', 'fulfilled', 'cancelled'
  )),
  fulfillment_result TEXT CHECK (fulfillment_result IN ('our_win', 'competitor_win', 'no_purchase', 'other')),
  fulfilled_date TEXT,
  current_blocker TEXT,
  owner_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  CHECK ((status = 'fulfilled') = (fulfillment_result IS NOT NULL)),
  CHECK ((status = 'fulfilled') = (fulfilled_date IS NOT NULL))
);

CREATE INDEX idx_need_org_status ON procurement_need (organization_unit_id, status, archived_at);
CREATE INDEX idx_need_owner_status ON procurement_need (owner_account_id, status, archived_at);
CREATE INDEX idx_need_budget_purchase ON procurement_need (budget_status, expected_purchase_date, archived_at);
CREATE INDEX idx_need_active_purchase ON procurement_need (expected_purchase_date, owner_account_id)
  WHERE archived_at IS NULL AND status IN ('identified', 'validating', 'active');

CREATE TABLE procurement_need_topic (
  procurement_need_id INTEGER NOT NULL REFERENCES procurement_need (id) ON DELETE CASCADE,
  research_topic_id INTEGER NOT NULL REFERENCES research_topic (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  PRIMARY KEY (procurement_need_id, research_topic_id)
);

CREATE INDEX idx_procurement_need_topic_topic ON procurement_need_topic (research_topic_id);

CREATE TABLE opportunity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  previous_opportunity_id INTEGER REFERENCES opportunity (id) ON DELETE RESTRICT,
  procurement_need_id INTEGER REFERENCES procurement_need (id) ON DELETE RESTRICT,
  organization_unit_id INTEGER NOT NULL REFERENCES organization_unit (id) ON DELETE RESTRICT,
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
  CHECK (stage = 'lead' OR procurement_need_id IS NOT NULL),
  CHECK (previous_opportunity_id IS NULL OR previous_opportunity_id != id)
);

CREATE INDEX idx_opp_pipeline ON opportunity (status, stage, expected_close_date, id);
CREATE INDEX idx_opp_owner_pipeline ON opportunity (owner_account_id, status, stage, expected_close_date);
CREATE INDEX idx_opp_org_active ON opportunity (organization_unit_id, status, archived_at);
CREATE INDEX idx_opp_need ON opportunity (procurement_need_id);
CREATE INDEX idx_opp_stale ON opportunity (owner_account_id, stage, last_meaningful_activity_at)
  WHERE archived_at IS NULL AND status = 'open';
CREATE INDEX idx_opp_next_action ON opportunity (owner_account_id, next_action_due_date)
  WHERE archived_at IS NULL AND status = 'open';

CREATE TABLE opportunity_product (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id INTEGER NOT NULL REFERENCES opportunity (id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES product (id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  estimated_unit_price_cents INTEGER NOT NULL CHECK (estimated_unit_price_cents >= 0),
  solution_role TEXT,
  remark TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_opportunity_product ON opportunity_product (opportunity_id, product_id);
CREATE INDEX idx_opp_product_product ON opportunity_product (product_id, opportunity_id);

CREATE TABLE opportunity_stakeholder (
  opportunity_id INTEGER NOT NULL REFERENCES opportunity (id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contact (id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN (
    'user',
    'technical_selector',
    'project_leader',
    'budget_owner',
    'procurement',
    'decision_maker',
    'tender_agent',
    'other'
  )),
  influence_level TEXT NOT NULL DEFAULT 'unknown' CHECK (influence_level IN ('low', 'medium', 'high', 'unknown')),
  attitude TEXT NOT NULL DEFAULT 'unknown' CHECK (attitude IN ('supportive', 'neutral', 'opposed', 'unknown')),
  remark TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (opportunity_id, contact_id, role)
);

CREATE INDEX idx_stakeholder_contact ON opportunity_stakeholder (contact_id, opportunity_id);

CREATE TABLE opportunity_competitor (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id INTEGER NOT NULL REFERENCES opportunity (id) ON DELETE CASCADE,
  competitor_name TEXT NOT NULL,
  product_text TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'withdrawn', 'won', 'lost', 'unknown')),
  strengths TEXT,
  weaknesses TEXT,
  remark TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_competitor_opportunity ON opportunity_competitor (opportunity_id, status);

CREATE TABLE opportunity_stage_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id INTEGER NOT NULL REFERENCES opportunity (id) ON DELETE RESTRICT,
  from_stage TEXT CHECK (from_stage IS NULL OR from_stage IN (
    'lead',
    'need_confirmed',
    'project_formed',
    'budget_confirmed',
    'solution_proposed',
    'spec_aligned',
    'procurement',
    'commercial'
  )),
  to_stage TEXT NOT NULL CHECK (to_stage IN (
    'lead',
    'need_confirmed',
    'project_formed',
    'budget_confirmed',
    'solution_proposed',
    'spec_aligned',
    'procurement',
    'commercial'
  )),
  reason TEXT,
  changed_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  changed_at TEXT NOT NULL
);

CREATE INDEX idx_opp_stage_history ON opportunity_stage_history (opportunity_id, changed_at DESC, id DESC);

CREATE TABLE activity (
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
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  CHECK (
    organization_unit_id IS NOT NULL
    OR contact_id IS NOT NULL
    OR research_project_id IS NOT NULL
    OR procurement_need_id IS NOT NULL
    OR opportunity_id IS NOT NULL
  ),
  CHECK (is_meaningful_progress = 0 OR opportunity_id IS NOT NULL)
);

CREATE INDEX idx_activity_opportunity ON activity (opportunity_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_org ON activity (organization_unit_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_contact ON activity (contact_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_project ON activity (research_project_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_need ON activity (procurement_need_id, occurred_at DESC, id DESC);
CREATE INDEX idx_activity_creator ON activity (created_by_account_id, occurred_at DESC);

-- Transitional task structure: identical to the final physical model except
-- service_case_id / idx_task_service, which slice 4 adds via table rebuild.
CREATE TABLE task (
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
  ),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);

CREATE INDEX idx_task_assignee_open ON task (assignee_account_id, due_at, priority, id)
  WHERE archived_at IS NULL AND status = 'pending';
CREATE INDEX idx_task_opportunity ON task (opportunity_id, status, due_at);
