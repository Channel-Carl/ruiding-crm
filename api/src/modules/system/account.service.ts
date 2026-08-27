import { PERMISSION_MODULES, normalizeUsername, type PermissionModule } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import { hashPassword } from '../../lib/crypto';
import { generateDefaultUsername, generateTemporaryPassword } from '../../lib/temporary-password';
import { PASSWORD_ALGORITHM } from '../../lib/constants';
import { auditStatement, guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import { AccountRepository, type AccountRow } from '../../db/repositories/account.repository';
import { toPublicAccount } from '../auth/account-public';

export class AccountService {
  constructor(private readonly db: D1Database) {}

  async list() {
    const repo = new AccountRepository(this.db);
    const rows = await repo.list(100, 0);
    const result = [];
    for (const row of rows) {
      result.push(toPublicAccount(row, await repo.permissions(row.id)));
    }
    return result;
  }

  async options() {
    const rows = await new AccountRepository(this.db).listActiveOptions();
    return rows.map((row) => ({ id: row.id, displayName: row.display_name }));
  }

  async create(input: {
    actor: AccountRow;
    username?: string;
    displayName?: string;
    temporaryPassword?: string;
    isAdmin: boolean;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const username = defaultText(input.username, '') || generateDefaultUsername();
    const displayName = defaultText(input.displayName, username);
    const tempRaw = input.temporaryPassword?.trim() ?? '';
    const generatedTemporaryPassword = !tempRaw;
    const temporaryPassword = tempRaw || generateTemporaryPassword();
    const usernameNormalized = normalizeUsername(username);
    if (!usernameNormalized) {
      throw new AppError('VALIDATION_ERROR', '用户名无效', { username: '用户名无效' });
    }
    const existing = await new AccountRepository(this.db).findByNormalizedUsername(
      usernameNormalized,
    );
    if (existing) {
      throw new AppError('DUPLICATE_USERNAME', '登录名已存在');
    }
    const hashed = await hashPassword(temporaryPassword);
    try {
      await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO account (
              username, username_normalized, password_algorithm, password_iterations,
              password_salt, password_hash, display_name, is_admin, is_active,
              must_change_password, password_changed_at, last_login_at, row_version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, NULL, 1, ?, ?)`,
          )
          .bind(
            username.trim(),
            usernameNormalized,
            PASSWORD_ALGORITHM,
            hashed.iterations,
            hashed.salt,
            hashed.hash,
            displayName.trim(),
            input.isAdmin ? 1 : 0,
            input.now,
            input.now,
            input.now,
          ),
        this.db
          .prepare(
            auditStatement({
              accountId: input.actor.id,
              action: 'account.create',
              entityType: 'account',
              entityId: null,
              after: {
                username: username.trim(),
                displayName: displayName.trim(),
                isAdmin: input.isAdmin,
              },
              requestId: input.requestId,
              ipHash: input.ipHash,
              createdAt: input.now,
            }).sql,
          )
          .bind(
            ...auditStatement({
              accountId: input.actor.id,
              action: 'account.create',
              entityType: 'account',
              entityId: null,
              after: {
                username: username.trim(),
                displayName: displayName.trim(),
                isAdmin: input.isAdmin,
              },
              requestId: input.requestId,
              ipHash: input.ipHash,
              createdAt: input.now,
            }).params,
          ),
      ]);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.toLowerCase().includes('unique')) {
        throw new AppError('DUPLICATE_USERNAME', '登录名已存在');
      }
      throw error;
    }
    const created = await new AccountRepository(this.db).findByNormalizedUsername(
      usernameNormalized,
    );
    if (!created) {
      throw new AppError('INTERNAL_ERROR', '创建账号失败');
    }
    await this.db
      .prepare(
        'UPDATE audit_log SET entity_id = ? WHERE request_id = ? AND action = ? AND entity_id IS NULL',
      )
      .bind(created.id, input.requestId, 'account.create')
      .run();
    const account = toPublicAccount(created, []);
    return generatedTemporaryPassword ? { ...account, generatedTemporaryPassword: temporaryPassword } : account;
  }

  async patch(input: {
    actor: AccountRow;
    id: number;
    displayName?: string;
    isAdmin?: boolean;
    isActive?: boolean;
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new AccountRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '账号不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }

    const nextAdmin = input.isAdmin === undefined ? current.is_admin === 1 : input.isAdmin;
    const nextActive = input.isActive === undefined ? current.is_active === 1 : input.isActive;
    const nextDisplay = input.displayName?.trim() ?? current.display_name;

    const removesAdminRole =
      current.is_admin === 1 && current.is_active === 1 && (!nextAdmin || !nextActive);
    if (removesAdminRole && (await repo.countActiveAdmins()) <= 1) {
      throw new AppError('LAST_ADMIN_REQUIRED', '不能停用或降级最后一个有效管理员');
    }

    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'account.update',
      entityType: 'account',
      entityId: current.id,
      before: {
        displayName: current.display_name,
        isAdmin: current.is_admin === 1,
        isActive: current.is_active === 1,
      },
      after: { displayName: nextDisplay, isAdmin: nextAdmin, isActive: nextActive },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'account', id: input.id, expectedRowVersion: input.rowVersion }],
      requireCondition: {
        sql: '? = 0 OR EXISTS (SELECT 1 FROM account other_admin WHERE other_admin.is_admin = 1 AND other_admin.is_active = 1 AND other_admin.id <> ?)',
        params: [removesAdminRole ? 1 : 0, input.id],
      },
    });

    const statements: D1PreparedStatement[] = [this.db.prepare(audit.sql).bind(...audit.params)];
    if (current.is_active === 1 && !nextActive) {
      statements.push(
        this.db
          .prepare(
            `UPDATE session SET revoked_at = ?, revoke_reason = 'account_deactivated'
             WHERE account_id = ? AND revoked_at IS NULL`,
          )
          .bind(input.now, current.id),
      );
    }
    const updateIndex = statements.length;
    statements.push(
      this.db
        .prepare(
          `UPDATE account
           SET display_name = ?, is_admin = ?, is_active = ?, updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ?`,
        )
        .bind(
          nextDisplay,
          nextAdmin ? 1 : 0,
          nextActive ? 1 : 0,
          input.now,
          input.id,
          input.rowVersion,
        ),
    );
    let results: Array<{ meta: { changes?: number } }>;
    try {
      results = await this.db.batch(statements);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : '';
      if (!message.includes('NOT NULL constraint failed')) {
        throw error;
      }
      const fresh = await repo.findById(input.id);
      if (!fresh || fresh.row_version !== input.rowVersion) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw new AppError('LAST_ADMIN_REQUIRED', '不能停用或降级最后一个有效管理员');
    }
    if ((results[updateIndex]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '账号更新未能生效');
    }
    const updated = await repo.findById(input.id);
    return toPublicAccount(updated ?? current, await repo.permissions(input.id));
  }

  async resetPassword(input: {
    actor: AccountRow;
    id: number;
    temporaryPassword: string;
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new AccountRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '账号不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const hashed = await hashPassword(input.temporaryPassword);
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'account.reset_password',
      entityType: 'account',
      entityId: input.id,
      after: { mustChangePassword: true },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'account', id: input.id, expectedRowVersion: input.rowVersion }],
    });
    const statements: D1PreparedStatement[] = [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(
          `UPDATE session SET revoked_at = ?, revoke_reason = 'password_reset'
           WHERE account_id = ? AND revoked_at IS NULL`,
        )
        .bind(input.now, input.id),
    ];
    const updateIndex = statements.length;
    statements.push(
      this.db
        .prepare(
          `UPDATE account SET
             password_iterations = ?, password_salt = ?, password_hash = ?,
             must_change_password = 1, password_changed_at = ?, updated_at = ?,
             row_version = row_version + 1
           WHERE id = ? AND row_version = ?`,
        )
        .bind(
          hashed.iterations,
          hashed.salt,
          hashed.hash,
          input.now,
          input.now,
          input.id,
          input.rowVersion,
        ),
    );
    let results: Array<{ meta: { changes?: number } }>;
    try {
      results = await this.db.batch(statements);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : '';
      if (!message.includes('NOT NULL constraint failed')) {
        throw error;
      }
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if ((results[updateIndex]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '密码更新未能生效');
    }
    const updated = await repo.findById(input.id);
    return toPublicAccount(updated ?? current, await repo.permissions(input.id));
  }

  async replacePermissions(input: {
    actor: AccountRow;
    id: number;
    rowVersion: number;
    permissions: Array<{
      module: PermissionModule;
      canView: boolean;
      canEdit: boolean;
      canArchive: boolean;
    }>;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new AccountRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '账号不存在');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const modules = new Set(input.permissions.map((item) => item.module));
    if (modules.size !== PERMISSION_MODULES.length) {
      throw new AppError('VALIDATION_ERROR', '必须一次保存全部功能的权限');
    }
    for (const item of input.permissions) {
      if ((item.canEdit || item.canArchive) && !item.canView) {
        throw new AppError('VALIDATION_ERROR', '开启编辑或归档前必须先开启查看', {
          [item.module]: '需要 view',
        });
      }
    }

    const statements: D1PreparedStatement[] = [
      this.db.prepare('DELETE FROM account_permission WHERE account_id = ?').bind(input.id),
    ];
    for (const item of input.permissions) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO account_permission (
              account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            input.id,
            item.module,
            item.canView ? 1 : 0,
            item.canEdit ? 1 : 0,
            item.canArchive ? 1 : 0,
            input.now,
            input.actor.id,
          ),
      );
    }
    let versionUpdateIndex = statements.length;
    statements.push(
      this.db
        .prepare(
          `UPDATE account SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?`,
        )
        .bind(input.now, input.id, input.rowVersion),
    );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'account.permissions',
      entityType: 'account',
      entityId: input.id,
      after: { permissions: input.permissions },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'account', id: input.id, expectedRowVersion: input.rowVersion }],
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    versionUpdateIndex += 1;

    let results: Array<{ meta: { changes?: number } }>;
    try {
      results = await this.db.batch(statements);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : '';
      if (message.includes('NOT NULL constraint failed')) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      if (message.includes('CHECK constraint failed')) {
        throw new AppError('VALIDATION_ERROR', '权限组合不被允许');
      }
      throw error;
    }
    if ((results[versionUpdateIndex]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '权限更新未能生效');
    }
    const updated = await repo.findById(input.id);
    return toPublicAccount(updated ?? current, await repo.permissions(input.id));
  }
}
