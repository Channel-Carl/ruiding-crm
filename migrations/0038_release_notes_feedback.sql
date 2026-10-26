CREATE TABLE system_release_read (
  account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  release_id TEXT NOT NULL CHECK(length(release_id) BETWEEN 1 AND 64),
  read_at TEXT NOT NULL,
  PRIMARY KEY(account_id, release_id)
);
CREATE TABLE system_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE RESTRICT,
  client_request_id TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('bug','feature','ui')),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 100),
  description TEXT NOT NULL CHECK(length(trim(description)) BETWEEN 1 AND 5000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','in_progress','resolved','rejected')),
  admin_reply TEXT CHECK(admin_reply IS NULL OR length(admin_reply) <= 3000),
  handled_by_account_id INTEGER REFERENCES account(id) ON DELETE RESTRICT,
  handled_at TEXT,
  breadcrumbs_json TEXT CHECK(breadcrumbs_json IS NULL OR (json_valid(breadcrumbs_json) AND length(CAST(breadcrumbs_json AS BLOB)) <= 16384)),
  diagnostics_cleared_at TEXT,
  client_build_id TEXT NOT NULL CHECK(length(client_build_id) BETWEEN 1 AND 64),
  server_build_id TEXT NOT NULL CHECK(length(server_build_id) BETWEEN 1 AND 64),
  row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(account_id, client_request_id),
  CHECK(status NOT IN ('resolved','rejected') OR length(trim(COALESCE(admin_reply,''))) > 0)
);
CREATE INDEX idx_feedback_owner_created ON system_feedback(account_id, created_at, id);
CREATE INDEX idx_feedback_status_created ON system_feedback(status, created_at, id);
