PRAGMA defer_foreign_keys = ON;

CREATE TABLE organization_unit_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id INTEGER REFERENCES organization_unit (id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN (
    'university',
    'research_institute',
    'academy',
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

INSERT INTO organization_unit_new (
  id, parent_id, type, name, short_name, normalized_name,
  province, city, address, website, importance, is_internal,
  owner_account_id, remark, row_version, created_at, updated_at,
  archived_at, archived_by_account_id
)
SELECT
  id, parent_id, type, name, short_name, normalized_name,
  province, city, address, website, importance, is_internal,
  owner_account_id, remark, row_version, created_at, updated_at,
  archived_at, archived_by_account_id
FROM organization_unit
ORDER BY id;

DROP TABLE organization_unit;
ALTER TABLE organization_unit_new RENAME TO organization_unit;

CREATE INDEX idx_org_parent_active ON organization_unit (parent_id, archived_at, name);
CREATE INDEX idx_org_normalized_active ON organization_unit (normalized_name, archived_at);
CREATE INDEX idx_org_type_region_active ON organization_unit (type, province, city, archived_at);
CREATE INDEX idx_org_owner_active ON organization_unit (owner_account_id, archived_at);
CREATE INDEX idx_org_importance_active ON organization_unit (importance, archived_at) WHERE archived_at IS NULL;

INSERT INTO sqlite_sequence (name, seq)
SELECT 'organization_unit', COALESCE((SELECT MAX(id) FROM organization_unit), 0)
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'organization_unit');
UPDATE sqlite_sequence
   SET seq = CASE
     WHEN seq < COALESCE((SELECT MAX(id) FROM organization_unit), 0)
     THEN COALESCE((SELECT MAX(id) FROM organization_unit), 0)
     ELSE seq
   END
 WHERE name = 'organization_unit';

PRAGMA defer_foreign_keys = OFF;

