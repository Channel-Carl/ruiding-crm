-- Slice 1 foundation schema.
-- Tables: account, account_permission, session, login_attempt, system_setting,
-- organization_unit, organization_alias, contact, contact_affiliation,
-- entity_merge_map, research_topic, organization_topic, contact_topic,
-- product, audit_log.
-- job_run and later business tables are created in subsequent slices.

CREATE TABLE account (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  username_normalized TEXT NOT NULL,
  password_algorithm TEXT NOT NULL CHECK (password_algorithm = 'pbkdf2-sha256'),
  password_iterations INTEGER NOT NULL CHECK (password_iterations > 0),
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
  password_changed_at TEXT NOT NULL,
  last_login_at TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_account_username_normalized ON account (username_normalized);
CREATE INDEX idx_account_active ON account (is_active, id);

CREATE TABLE account_permission (
  account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  module TEXT NOT NULL CHECK (module IN (
    'customer_map',
    'research',
    'opportunity',
    'work',
    'contract',
    'asset',
    'service',
    'dashboard',
    'system'
  )),
  can_view INTEGER NOT NULL DEFAULT 0 CHECK (can_view IN (0, 1)),
  can_edit INTEGER NOT NULL DEFAULT 0 CHECK (can_edit IN (0, 1)),
  can_archive INTEGER NOT NULL DEFAULT 0 CHECK (can_archive IN (0, 1)),
  updated_at TEXT NOT NULL,
  updated_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  PRIMARY KEY (account_id, module),
  CHECK ((can_edit = 0 AND can_archive = 0) OR can_view = 1)
);

CREATE TABLE session (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  absolute_expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revoke_reason TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_session_token_hash ON session (token_hash);
CREATE INDEX idx_session_account_active ON session (account_id, revoked_at, expires_at);
CREATE INDEX idx_session_expiry ON session (expires_at);

CREATE TABLE login_attempt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username_normalized TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  succeeded INTEGER NOT NULL CHECK (succeeded IN (0, 1)),
  attempted_at TEXT NOT NULL
);

CREATE INDEX idx_login_attempt_user_time ON login_attempt (username_normalized, attempted_at DESC);
CREATE INDEX idx_login_attempt_ip_time ON login_attempt (ip_hash, attempted_at DESC);

CREATE TABLE system_setting (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  description TEXT NOT NULL,
  updated_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL
);

CREATE TABLE organization_unit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id INTEGER REFERENCES organization_unit (id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN (
    'university',
    'research_institute',
    'college',
    'department',
    'laboratory',
    'research_group',
    'station',
    'enterprise',
    'government',
    'other'
  )),
  name TEXT NOT NULL,
  short_name TEXT,
  normalized_name TEXT NOT NULL,
  province TEXT,
  city TEXT,
  address TEXT,
  website TEXT,
  importance TEXT NOT NULL DEFAULT 'normal' CHECK (importance IN ('key', 'normal', 'low')),
  is_internal INTEGER NOT NULL DEFAULT 0 CHECK (is_internal IN (0, 1)),
  owner_account_id INTEGER REFERENCES account (id) ON DELETE SET NULL,
  remark TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT,
  CHECK (parent_id IS NULL OR parent_id != id)
);

CREATE INDEX idx_org_parent_active ON organization_unit (parent_id, archived_at, name);
CREATE INDEX idx_org_normalized_active ON organization_unit (normalized_name, archived_at);
CREATE INDEX idx_org_type_region_active ON organization_unit (type, province, city, archived_at);
CREATE INDEX idx_org_owner_active ON organization_unit (owner_account_id, archived_at);
CREATE INDEX idx_org_importance_active ON organization_unit (importance, archived_at) WHERE archived_at IS NULL;

CREATE TABLE organization_alias (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  organization_unit_id INTEGER NOT NULL REFERENCES organization_unit (id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  normalized_alias TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_organization_alias_org_normalized ON organization_alias (organization_unit_id, normalized_alias);
CREATE INDEX idx_org_alias_normalized ON organization_alias (normalized_alias);

CREATE TABLE contact (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  title TEXT,
  phone TEXT,
  phone_normalized TEXT,
  email TEXT,
  email_normalized TEXT,
  wechat TEXT,
  office_address TEXT,
  profile_summary TEXT,
  owner_account_id INTEGER REFERENCES account (id) ON DELETE SET NULL,
  last_contact_at TEXT,
  remark TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by_account_id INTEGER REFERENCES account (id) ON DELETE RESTRICT
);

CREATE INDEX idx_contact_name_active ON contact (name, archived_at);
CREATE INDEX idx_contact_phone_active ON contact (phone_normalized, archived_at) WHERE phone_normalized IS NOT NULL;
CREATE INDEX idx_contact_email_active ON contact (email_normalized, archived_at) WHERE email_normalized IS NOT NULL;
CREATE INDEX idx_contact_owner_last ON contact (owner_account_id, last_contact_at, archived_at);

CREATE TABLE contact_affiliation (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL REFERENCES contact (id) ON DELETE RESTRICT,
  organization_unit_id INTEGER NOT NULL REFERENCES organization_unit (id) ON DELETE RESTRICT,
  position TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  start_date TEXT,
  end_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);

CREATE UNIQUE INDEX uq_contact_affiliation_span ON contact_affiliation (contact_id, organization_unit_id, start_date);
CREATE UNIQUE INDEX uq_contact_current_primary ON contact_affiliation (contact_id) WHERE is_primary = 1 AND end_date IS NULL;
CREATE INDEX idx_affiliation_org_current ON contact_affiliation (organization_unit_id, end_date, contact_id);
CREATE INDEX idx_affiliation_contact_current ON contact_affiliation (contact_id, end_date);

CREATE TABLE entity_merge_map (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('organization_unit', 'contact', 'asset')),
  source_id INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  merged_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  merged_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_entity_merge_source ON entity_merge_map (entity_type, source_id);

CREATE TABLE research_topic (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id INTEGER REFERENCES research_topic (id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (parent_id IS NULL OR parent_id != id)
);

CREATE UNIQUE INDEX uq_research_topic_normalized_name ON research_topic (normalized_name);
CREATE INDEX idx_topic_parent_active ON research_topic (parent_id, is_active, sort_order, name);

CREATE TABLE organization_topic (
  organization_unit_id INTEGER NOT NULL REFERENCES organization_unit (id) ON DELETE CASCADE,
  research_topic_id INTEGER NOT NULL REFERENCES research_topic (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  PRIMARY KEY (organization_unit_id, research_topic_id)
);

CREATE INDEX idx_organization_topic_topic ON organization_topic (research_topic_id);

CREATE TABLE contact_topic (
  contact_id INTEGER NOT NULL REFERENCES contact (id) ON DELETE CASCADE,
  research_topic_id INTEGER NOT NULL REFERENCES research_topic (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  created_by_account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE RESTRICT,
  PRIMARY KEY (contact_id, research_topic_id)
);

CREATE INDEX idx_contact_topic_topic ON contact_topic (research_topic_id);

CREATE TABLE product (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand TEXT NOT NULL,
  brand_normalized TEXT NOT NULL,
  model TEXT NOT NULL,
  model_normalized TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_product_brand_model ON product (brand_normalized, model_normalized);
CREATE INDEX idx_product_active_category ON product (is_active, category, brand, model);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER REFERENCES account (id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  request_id TEXT NOT NULL,
  ip_hash TEXT,
  created_at TEXT NOT NULL,
  CHECK (before_json IS NULL OR json_valid(before_json)),
  CHECK (after_json IS NULL OR json_valid(after_json))
);

CREATE INDEX idx_audit_entity ON audit_log (entity_type, entity_id, created_at DESC, id DESC);
CREATE INDEX idx_audit_account ON audit_log (account_id, created_at DESC, id DESC);
CREATE INDEX idx_audit_request ON audit_log (request_id);
