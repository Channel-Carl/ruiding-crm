import { PERMISSION_MODULES, normalizeUsername, supportsModuleArchive } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { hashPassword, sha256Hex, timingSafeEqual } from '../../lib/crypto';
import { PASSWORD_ALGORITHM } from '../../lib/constants';
import {
  guardedAuditStatement,
  DEFAULT_SYSTEM_SETTINGS,
} from '../../db/transaction/audit-and-settings';
import {
  isGuardedAuditFailure,
  isUniqueConstraintFailure,
} from '../../db/transaction/guarded-batch';
import { AccountRepository } from '../../db/repositories/account.repository';
import { contractUndoBoundaryStatements } from '../../db/transaction/contract-undo-boundary';

export class SetupService {
  constructor(private readonly db: D1Database) {}

  async status(): Promise<{ needsSetup: boolean }> {
    const count = await new AccountRepository(this.db).count();
    return { needsSetup: count === 0 };
  }

  async createAdmin(input: {
    username: string;
    displayName: string;
    password: string;
    bootstrapToken: string | undefined;
    expectedToken: string | undefined;
    now: string;
    requestId: string;
    ipHash: string | null;
  }): Promise<{ id: number }> {
    if (
      !input.expectedToken ||
      !input.bootstrapToken ||
      !(await timingSafeEqual(
        new TextEncoder().encode(await sha256Hex(input.bootstrapToken)),
        new TextEncoder().encode(await sha256Hex(input.expectedToken)),
      ))
    ) {
      throw new AppError('FORBIDDEN', '开通口令不对，请向系统负责人确认后再试');
    }

    const usernameNormalized = normalizeUsername(input.username);
    if (!usernameNormalized) {
      throw new AppError('VALIDATION_ERROR', '请填写有效的用户名（不要只填空格或符号）', {
        username: '请填写有效用户名',
      });
    }

    const hashed = await hashPassword(input.password);
    const accountSql = `INSERT INTO account (
        username, username_normalized, password_algorithm, password_iterations,
        password_salt, password_hash, display_name, is_admin, is_active,
        must_change_password, password_changed_at, last_login_at, row_version, created_at, updated_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, 1, 1, 0, ?, NULL, 1, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM account)`;

    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(accountSql)
        .bind(
          input.username.trim(),
          usernameNormalized,
          PASSWORD_ALGORITHM,
          hashed.iterations,
          hashed.salt,
          hashed.hash,
          input.displayName.trim(),
          input.now,
          input.now,
          input.now,
        ),
    ];

    for (const moduleName of PERMISSION_MODULES) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO account_permission (
              account_id, module, can_view, can_edit, can_archive, updated_at, updated_by_account_id
            )
              SELECT a.id, ?, 1, 1, ?, ?, a.id
            FROM account a
            WHERE a.username_normalized = ?
              AND a.created_at = ?
              AND NOT EXISTS (
                SELECT 1 FROM account_permission p WHERE p.account_id = a.id AND p.module = ?
              )`,
          )
          .bind(
            moduleName,
            supportsModuleArchive(moduleName) ? 1 : 0,
            input.now,
            usernameNormalized,
            input.now,
            moduleName,
          ),
      );
    }

    for (const setting of DEFAULT_SYSTEM_SETTINGS) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO system_setting (key, value_json, description, updated_by_account_id, updated_at)
             SELECT ?, CASE WHEN ? = 'security.super_admin_account_id' THEN CAST(a.id AS TEXT) ELSE ? END,
                    ?, a.id, ?
             FROM account a
             WHERE a.username_normalized = ? AND a.created_at = ?
               AND NOT EXISTS (SELECT 1 FROM system_setting s WHERE s.key = ?)`,
          )
          .bind(
            setting.key,
            setting.key,
            JSON.stringify(setting.value),
            setting.description,
            input.now,
            usernameNormalized,
            input.now,
            setting.key,
          ),
      );
    }

    const audit = guardedAuditStatement({
      accountId: {
        sql: '(SELECT id FROM account WHERE username_normalized = ? AND created_at = ?)',
        params: [usernameNormalized, input.now],
      },
      action: 'setup.admin',
      entityType: 'account',
      entityId: {
        sql: '(SELECT id FROM account WHERE username_normalized = ? AND created_at = ?)',
        params: [usernameNormalized, input.now],
      },
      after: {
        username: input.username.trim(),
        displayName: input.displayName.trim(),
        isAdmin: true,
        isActive: true,
        credentialChanged: true,
        requiresCredentialChange: false,
        rowVersion: 1,
        permissions: PERMISSION_MODULES.map((module) => ({
          module,
          canView: true,
          canEdit: true,
          canArchive: supportsModuleArchive(module),
        })),
        initializedSettingKeys: DEFAULT_SYSTEM_SETTINGS.map((setting) => setting.key),
      },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
    });
    // The guard observes the account INSERT, before permissions/settings change changes().
    statements.splice(1, 0, this.db.prepare(audit.sql).bind(...audit.params));

    const boundarySource = { accountId: null, requestId: input.requestId, ipHash: input.ipHash, createdAt: input.now };
    statements.push(...contractUndoBoundaryStatements(this.db, boundarySource));

    try {
      await this.db.batch(statements);
    } catch (error) {
      if (
        isGuardedAuditFailure(error) ||
        isUniqueConstraintFailure(error, 'account.username_normalized')
      ) {
        throw new AppError(
          'ALREADY_INITIALIZED',
          '系统已经开通过了，请直接登录。如需重新开通请联系系统负责人。',
        );
      }
      throw error;
    }

    const created = await new AccountRepository(this.db).findByNormalizedUsername(
      usernameNormalized,
    );
    if (!created || created.created_at !== input.now) {
      throw new AppError(
        'ALREADY_INITIALIZED',
        '系统已经开通过了，请直接登录。如需重新开通请联系系统负责人。',
      );
    }
    return { id: created.id };
  }
}
