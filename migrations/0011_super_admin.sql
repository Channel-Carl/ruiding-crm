-- Protect the Carl account as the hidden highest-privilege administrator.
UPDATE account
SET is_admin = 1,
    is_active = 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    row_version = row_version + 1
WHERE username_normalized = 'carl'
  AND (is_admin <> 1 OR is_active <> 1);

INSERT INTO system_setting (
  key,
  value_json,
  description,
  updated_by_account_id,
  updated_at
)
SELECT
  'security.super_admin_account_id',
  CAST(id AS TEXT),
  '最高管理者账号 ID',
  id,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM account
WHERE username_normalized = 'carl'
ON CONFLICT(key) DO UPDATE SET
  value_json = excluded.value_json,
  description = excluded.description,
  updated_by_account_id = excluded.updated_by_account_id,
  updated_at = excluded.updated_at;
