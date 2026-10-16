import {
  PERMISSION_MODULES,
  normalizeUsername,
  type ContractFieldPermissions,
  type PermissionModule,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import { hashPassword } from '../../lib/crypto';
import { generateDefaultUsername, generateTemporaryPassword } from '../../lib/temporary-password';
import { PASSWORD_ALGORITHM } from '../../lib/constants';
import { auditStatement, guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import {
  isCheckConstraintFailure,
  isGuardedAuditFailure,
  isUniqueConstraintFailure,
} from '../../db/transaction/guarded-batch';
import { AccountRepository, type AccountRow } from '../../db/repositories/account.repository';
import { toPublicAccount } from '../auth/account-public';
import { sessionRevocationAudit } from '../auth/session-audit';

const DELETED_ACCOUNT_PREFIX = '__deleted_account_';

function isDeletedAccount(account: AccountRow): boolean {
  return account.username_normalized.startsWith(DELETED_ACCOUNT_PREFIX);
}

async function assertManageableAccount(repo: AccountRepository, accountId: number): Promise<void> {
  if ((await repo.superAdminId()) === accountId) {
    throw new AppError('FORBIDDEN', '最高管理者账号不能在这里改，请联系系统负责人');
  }
}

export class AccountService {
  constructor(private readonly db: D1Database) {}

  async list() {
    const repo = new AccountRepository(this.db);
    const rows = await repo.list(100, 0);
    const superAdminId = await repo.superAdminId();
    const result = [];
    for (const row of rows) {
      if (row.id === superAdminId) continue;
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
      throw new AppError('VALIDATION_ERROR', '请填写有效的用户名（不要只填空格或符号）', {
        username: '请填写有效用户名',
      });
    }
    const existing = await new AccountRepository(this.db).findByNormalizedUsername(
      usernameNormalized,
    );
    if (existing) {
      throw new AppError('DUPLICATE_USERNAME', '这个登录名已经有人用了，请换一个');
    }
    const hashed = await hashPassword(temporaryPassword);
    const audit = auditStatement({
      accountId: input.actor.id,
      action: 'account.create',
      entityType: 'account',
      entityId: {
        sql: '(SELECT id FROM account WHERE username_normalized = ?)',
        params: [usernameNormalized],
      },
      after: {
        username: username.trim(),
        displayName: displayName.trim(),
        isAdmin: input.isAdmin,
        isActive: true,
        requiresCredentialChange: true,
        credentialChanged: true,
        rowVersion: 1,
      },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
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
        this.db.prepare(audit.sql).bind(...audit.params),
      ]);
    } catch (error) {
      if (isUniqueConstraintFailure(error, 'account.username_normalized')) {
        throw new AppError('DUPLICATE_USERNAME', '这个登录名已经有人用了，请换一个');
      }
      throw error;
    }
    const created = await new AccountRepository(this.db).findByNormalizedUsername(
      usernameNormalized,
    );
    if (!created) {
      throw new AppError('INTERNAL_ERROR', '账号没有创建成功，请稍后重试');
    }
    const account = toPublicAccount(created, []);
    return generatedTemporaryPassword
      ? { ...account, generatedTemporaryPassword: temporaryPassword }
      : account;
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
    await assertManageableAccount(repo, input.id);
    const current = await repo.findById(input.id);
    if (!current || isDeletedAccount(current)) {
      throw new AppError('NOT_FOUND', '找不到这个账号。请返回列表刷新后再打开。');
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
      throw new AppError(
        'LAST_ADMIN_REQUIRED',
        '至少要留一个可用的管理员，请先指定其他人再停用或删除',
      );
    }

    const operationId = crypto.randomUUID();
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'account.update',
      entityType: 'account',
      entityId: current.id,
      before: {
        displayName: current.display_name,
        isAdmin: current.is_admin === 1,
        isActive: current.is_active === 1,
        rowVersion: current.row_version,
      },
      after: {
        displayName: nextDisplay,
        isAdmin: nextAdmin,
        isActive: nextActive,
        rowVersion: current.row_version + 1,
      },
      metadata: { operationId },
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
      const revoked = sessionRevocationAudit({
        accountId: current.id,
        actorAccountId: input.actor.id,
        reason: 'account_deactivated',
        operationId,
        now: input.now,
        requestId: input.requestId,
        ipHash: input.ipHash,
      });
      statements.push(this.db.prepare(revoked.sql).bind(...revoked.params));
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
      if (!isGuardedAuditFailure(error)) {
        throw error;
      }
      const fresh = await repo.findById(input.id);
      if (!fresh || fresh.row_version !== input.rowVersion) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw new AppError(
        'LAST_ADMIN_REQUIRED',
        '至少要留一个可用的管理员，请先指定其他人再停用或删除',
      );
    }
    if ((results[updateIndex]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '没有保存成功，请刷新后再试');
    }
    const updated = await repo.findById(input.id);
    return toPublicAccount(updated ?? current, await repo.permissions(input.id));
  }

  async delete(input: {
    actor: AccountRow;
    id: number;
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }): Promise<void> {
    if (!Number.isInteger(input.id) || input.id <= 0) {
      throw new AppError('VALIDATION_ERROR', '找不到这个账号，请刷新列表后再试');
    }
    const repo = new AccountRepository(this.db);
    await assertManageableAccount(repo, input.id);
    if (input.actor.id === input.id) {
      throw new AppError('FORBIDDEN', '不能删除当前正在使用的账号。请换一个账号登录后再删。');
    }
    const current = await repo.findById(input.id);
    if (!current || isDeletedAccount(current)) {
      throw new AppError('NOT_FOUND', '找不到这个账号。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }

    const removesAdmin = current.is_admin === 1 && current.is_active === 1;
    if (removesAdmin && (await repo.countActiveAdmins()) <= 1) {
      throw new AppError('LAST_ADMIN_REQUIRED', '至少要留一个可用的管理员，请先指定其他人再删除');
    }

    const tombstoneUsername = `${DELETED_ACCOUNT_PREFIX}${current.id}_${input.requestId.replace(/[^a-zA-Z0-9]/g, '')}`;
    const oldPermissions = await repo.permissions(input.id);
    const operationId = crypto.randomUUID();
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'account.delete',
      entityType: 'account',
      entityId: current.id,
      before: {
        username: current.username,
        displayName: current.display_name,
        isAdmin: current.is_admin === 1,
        isActive: current.is_active === 1,
        rowVersion: current.row_version,
        permissions: oldPermissions,
      },
      after: {
        username: tombstoneUsername,
        displayName: current.display_name,
        isAdmin: false,
        isActive: false,
        rowVersion: current.row_version + 1,
        permissions: [],
        requiresCredentialChange: true,
        deleted: true,
      },
      metadata: { operationId },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'account', id: input.id, expectedRowVersion: input.rowVersion }],
      requireCondition: {
        sql: '? = 0 OR EXISTS (SELECT 1 FROM account other_admin WHERE other_admin.is_admin = 1 AND other_admin.is_active = 1 AND other_admin.id <> ?)',
        params: [removesAdmin ? 1 : 0, input.id],
      },
    });

    const revoked = sessionRevocationAudit({
      accountId: input.id,
      actorAccountId: input.actor.id,
      reason: 'account_deleted',
      operationId,
      now: input.now,
      requestId: input.requestId,
      ipHash: input.ipHash,
    });
    const statements: D1PreparedStatement[] = [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db.prepare(revoked.sql).bind(...revoked.params),
      this.db
        .prepare(
          `UPDATE session SET revoked_at = ?, revoke_reason = 'account_deleted'
           WHERE account_id = ? AND revoked_at IS NULL`,
        )
        .bind(input.now, input.id),
      this.db.prepare('DELETE FROM account_permission WHERE account_id = ?').bind(input.id),
    ];
    const updateIndex = statements.length;
    statements.push(
      this.db
        .prepare(
          `UPDATE account
           SET username = ?, username_normalized = ?, is_admin = 0, is_active = 0,
               must_change_password = 1, updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ?`,
        )
        .bind(tombstoneUsername, tombstoneUsername, input.now, input.id, input.rowVersion),
    );

    let results: Array<{ meta: { changes?: number } }>;
    try {
      results = await this.db.batch(statements);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      if (!isGuardedAuditFailure(error)) {
        throw error;
      }
      const fresh = await repo.findById(input.id);
      if (!fresh || isDeletedAccount(fresh)) {
        throw new AppError('NOT_FOUND', '找不到这个账号。请返回列表刷新后再打开。');
      }
      if (fresh.row_version !== input.rowVersion) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw new AppError('LAST_ADMIN_REQUIRED', '至少要留一个可用的管理员，请先指定其他人再删除');
    }
    if ((results[updateIndex]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '删除没有完成，请刷新后再试');
    }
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
    await assertManageableAccount(repo, input.id);
    const current = await repo.findById(input.id);
    if (!current || isDeletedAccount(current)) {
      throw new AppError('NOT_FOUND', '找不到这个账号。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const hashed = await hashPassword(input.temporaryPassword);
    const operationId = crypto.randomUUID();
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'account.reset_password',
      entityType: 'account',
      entityId: input.id,
      before: {
        requiresCredentialChange: current.must_change_password === 1,
        rowVersion: current.row_version,
      },
      after: {
        requiresCredentialChange: true,
        credentialChanged: true,
        rowVersion: current.row_version + 1,
      },
      metadata: { operationId },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'account', id: input.id, expectedRowVersion: input.rowVersion }],
    });
    const revoked = sessionRevocationAudit({
      accountId: input.id,
      actorAccountId: input.actor.id,
      reason: 'password_reset',
      operationId,
      now: input.now,
      requestId: input.requestId,
      ipHash: input.ipHash,
    });
    const statements: D1PreparedStatement[] = [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db.prepare(revoked.sql).bind(...revoked.params),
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
      if (isGuardedAuditFailure(error)) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw error;
    }
    if ((results[updateIndex]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '密码没有改成功，请刷新后再试');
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
    contractFieldPermissions?: ContractFieldPermissions;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new AccountRepository(this.db);
    await assertManageableAccount(repo, input.id);
    const current = await repo.findById(input.id);
    if (!current || isDeletedAccount(current)) {
      throw new AppError('NOT_FOUND', '找不到这个账号。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const suppliedModules = new Set(input.permissions.map((item) => item.module));
    const optionalModules = new Set([
      'procurement',
      'inventory',
      'delivery',
      'supply_cost',
      'monthly_profit',
    ]);
    const missingModules = PERMISSION_MODULES.filter((module) => !suppliedModules.has(module));
    if (
      suppliedModules.size !== input.permissions.length ||
      missingModules.some((module) => module !== 'payment' && !optionalModules.has(module))
    ) {
      throw new AppError('VALIDATION_ERROR', '请一次保存全部功能的权限，不要漏掉某个模块');
    }
    const legacyContractPermission = input.permissions.find((item) => item.module === 'contract');
    const autoFilledOptional = missingModules
      .filter((m) => optionalModules.has(m))
      .map((m) => ({ module: m, canView: false, canEdit: false, canArchive: false }));
    const permissions = [
      ...input.permissions,
      ...(missingModules.includes('payment')
        ? [
            {
              module: 'payment' as const,
              canView: legacyContractPermission?.canView ?? false,
              canEdit: legacyContractPermission?.canEdit ?? false,
              canArchive: false,
            },
          ]
        : []),
      ...autoFilledOptional,
    ];
    for (const item of permissions) {
      if ((item.canEdit || item.canArchive) && !item.canView) {
        throw new AppError('VALIDATION_ERROR', '要开「编辑」或「归档」，请先勾选「查看」', {
          [item.module]: '需要 view',
        });
      }
    }
    const contractPermission = permissions.find((item) => item.module === 'contract');
    const existingPermissions = await repo.permissions(input.id);
    const existingContractPermission = existingPermissions.find(
      (item) => item.module === 'contract',
    );
    const contractFieldPermissions = input.contractFieldPermissions ?? {
      canViewAmount:
        existingContractPermission?.can_view_contract_amount === 1 ||
        (!existingContractPermission && contractPermission?.canView === true),
      canViewActualAmount:
        existingContractPermission?.can_view_actual_contract_amount === 1 ||
        (!existingContractPermission && contractPermission?.canView === true),
      canViewBuyer:
        existingContractPermission?.can_view_contract_buyer === 1 ||
        (!existingContractPermission && contractPermission?.canView === true),
      canViewPaymentStatus:
        existingContractPermission?.can_view_payment_status === 1 ||
        (!existingContractPermission && contractPermission?.canView === true),
    };
    if (Object.values(contractFieldPermissions).some(Boolean) && !contractPermission?.canView) {
      throw new AppError('VALIDATION_ERROR', '要开启合同字段权限，请先勾选合同「查看」');
    }

    const statements: D1PreparedStatement[] = [
      this.db.prepare('DELETE FROM account_permission WHERE account_id = ?').bind(input.id),
    ];
    for (const item of permissions) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO account_permission (
              account_id, module, can_view, can_edit, can_archive,
              can_view_contract_amount, can_view_actual_contract_amount,
              can_view_contract_buyer, can_view_payment_status,
              updated_at, updated_by_account_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            input.id,
            item.module,
            item.canView ? 1 : 0,
            item.canEdit ? 1 : 0,
            item.canArchive ? 1 : 0,
            item.module === 'contract' && contractFieldPermissions.canViewAmount ? 1 : 0,
            item.module === 'contract' && contractFieldPermissions.canViewActualAmount ? 1 : 0,
            item.module === 'contract' && contractFieldPermissions.canViewBuyer ? 1 : 0,
            item.module === 'contract' && contractFieldPermissions.canViewPaymentStatus ? 1 : 0,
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
      before: {
        permissions: existingPermissions.map((p) => ({
          module: p.module,
          canView: p.can_view === 1,
          canEdit: p.can_edit === 1,
          canArchive: p.can_archive === 1,
        })),
        contractFieldPermissions: {
          canViewAmount: existingContractPermission?.can_view_contract_amount === 1,
          canViewActualAmount: existingContractPermission?.can_view_actual_contract_amount === 1,
          canViewBuyer: existingContractPermission?.can_view_contract_buyer === 1,
          canViewPaymentStatus: existingContractPermission?.can_view_payment_status === 1,
        },
        rowVersion: current.row_version,
      },
      after: {
        permissions,
        contractFieldPermissions,
        rowVersion: current.row_version + 1,
      },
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
      if (isGuardedAuditFailure(error)) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      // Real D1 CHECK text is the constraint expression, not the table name.
      if (isCheckConstraintFailure(error, 'can_archive = 0')) {
        throw new AppError(
          'VALIDATION_ERROR',
          '这个权限组合不允许。请先勾选「查看」，再开「编辑」或「归档」',
        );
      }
      throw error;
    }
    if ((results[versionUpdateIndex]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '权限没有保存成功，请刷新后再试');
    }
    const updated = await repo.findById(input.id);
    return toPublicAccount(updated ?? current, await repo.permissions(input.id));
  }
}
