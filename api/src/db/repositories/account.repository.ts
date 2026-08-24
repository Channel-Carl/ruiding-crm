export type AccountRow = {
  id: number;
  username: string;
  username_normalized: string;
  password_algorithm: string;
  password_iterations: number;
  password_salt: string;
  password_hash: string;
  display_name: string;
  is_admin: number;
  is_active: number;
  must_change_password: number;
  password_changed_at: string;
  last_login_at: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
};

export type PermissionRow = {
  account_id: number;
  module: string;
  can_view: number;
  can_edit: number;
  can_archive: number;
};

export type SessionRow = {
  id: number;
  account_id: number;
  token_hash: string;
  expires_at: string;
  absolute_expires_at: string;
  revoked_at: string | null;
};

export class AccountRepository {
  constructor(private readonly db: D1Database) {}

  count(): Promise<number> {
    return this.db
      .prepare('SELECT COUNT(*) AS count FROM account')
      .first<{ count: number }>()
      .then((row) => row?.count ?? 0);
  }

  findByNormalizedUsername(usernameNormalized: string): Promise<AccountRow | null> {
    return this.db
      .prepare('SELECT * FROM account WHERE username_normalized = ?')
      .bind(usernameNormalized)
      .first<AccountRow>();
  }

  findById(id: number): Promise<AccountRow | null> {
    return this.db.prepare('SELECT * FROM account WHERE id = ?').bind(id).first<AccountRow>();
  }

  list(limit: number, offset: number): Promise<AccountRow[]> {
    return this.db
      .prepare(
        `SELECT * FROM account ORDER BY id ASC LIMIT ? OFFSET ?`,
      )
      .bind(limit, offset)
      .all<AccountRow>()
      .then((result) => result.results);
  }

  listActiveOptions(): Promise<Array<{ id: number; display_name: string }>> {
    return this.db
      .prepare(
        `SELECT id, display_name FROM account WHERE is_active = 1 ORDER BY display_name ASC, id ASC`,
      )
      .all<{ id: number; display_name: string }>()
      .then((result) => result.results);
  }

  permissions(accountId: number): Promise<PermissionRow[]> {
    return this.db
      .prepare(
        `SELECT account_id, module, can_view, can_edit, can_archive
         FROM account_permission WHERE account_id = ? ORDER BY module`,
      )
      .bind(accountId)
      .all<PermissionRow>()
      .then((result) => result.results);
  }

  countActiveAdmins(): Promise<number> {
    return this.db
      .prepare('SELECT COUNT(*) AS count FROM account WHERE is_admin = 1 AND is_active = 1')
      .first<{ count: number }>()
      .then((row) => row?.count ?? 0);
  }
}

export class SessionRepository {
  constructor(private readonly db: D1Database) {}

  findActiveByTokenHash(tokenHash: string, now: string): Promise<SessionRow | null> {
    return this.db
      .prepare(
        `SELECT id, account_id, token_hash, expires_at, absolute_expires_at, revoked_at
         FROM session
         WHERE token_hash = ?
           AND revoked_at IS NULL
           AND expires_at > ?
           AND absolute_expires_at > ?`,
      )
      .bind(tokenHash, now, now)
      .first<SessionRow>();
  }
}

export class LoginAttemptRepository {
  constructor(private readonly db: D1Database) {}

  async recentFailures(usernameNormalized: string, ipHash: string, since: string): Promise<number> {
    const byUser = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM login_attempt
         WHERE username_normalized = ? AND succeeded = 0 AND attempted_at >= ?`,
      )
      .bind(usernameNormalized, since)
      .first<{ count: number }>();
    const byIp = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM login_attempt
         WHERE ip_hash = ? AND succeeded = 0 AND attempted_at >= ?`,
      )
      .bind(ipHash, since)
      .first<{ count: number }>();
    return Math.max(byUser?.count ?? 0, byIp?.count ?? 0);
  }
}
