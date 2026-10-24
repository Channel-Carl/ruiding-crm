import {
  SUPPORTED_LIST_IDS,
  type ListColumnSettingDto,
  type PutListColumnSettingRequest,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { auditStatement } from '../../db/transaction/audit-and-settings';
import type { AccountRow } from '../../db/repositories/account.repository';

export class UiSettingService {
  constructor(private readonly db: D1Database) {}

  private validateListId(listId: string) {
    if (!SUPPORTED_LIST_IDS.includes(listId as any)) {
      throw new AppError('VALIDATION_ERROR', `不支持的列表标识: ${listId}`);
    }
  }

  async getListSetting(listId: string): Promise<ListColumnSettingDto | null> {
    this.validateListId(listId);
    const key = `ui.list.${listId}`;
    const row = await this.db
      .prepare(
        `SELECT s.key, s.value_json, s.updated_at, a.display_name AS updated_by
         FROM system_setting s
         LEFT JOIN account a ON a.id = s.updated_by_account_id
         WHERE s.key = ?`,
      )
      .bind(key)
      .first<{
        key: string;
        value_json: string;
        updated_at: string;
        updated_by: string | null;
      }>();

    if (!row) {
      return null;
    }

    try {
      const parsed = JSON.parse(row.value_json) as {
        version: number;
        columns: any[];
      };
      return {
        listId,
        version: parsed.version ?? 1,
        columns: parsed.columns ?? [],
        updatedAt: row.updated_at,
        updatedBy: row.updated_by ?? undefined,
      };
    } catch {
      return null;
    }
  }

  async saveListSetting(input: {
    actor: AccountRow;
    listId: string;
    request: PutListColumnSettingRequest;
    now: string;
    requestId: string;
    ipHash: string | null;
  }): Promise<ListColumnSettingDto> {
    this.validateListId(input.listId);
    const key = `ui.list.${input.listId}`;
    const desc = `系统默认列表配置: ${input.listId}`;

    const existing = await this.db
      .prepare('SELECT value_json FROM system_setting WHERE key = ?')
      .bind(key)
      .first<{ value_json: string }>();

    let currentVersion = 0;
    let beforeJson: Record<string, unknown> | null = null;

    if (existing) {
      try {
        const parsed = JSON.parse(existing.value_json) as {
          version: number;
          columns: any[];
        };
        currentVersion = parsed.version ?? 0;
        beforeJson = parsed;
      } catch {
        currentVersion = 0;
      }

      if (input.request.version !== currentVersion) {
        throw new AppError('STALE_WRITE', '该列表的系统默认设置已被其他人修改，请刷新后再保存');
      }
    }

    const nextVersion = currentVersion + 1;
    const nextPayload = {
      listId: input.listId,
      version: nextVersion,
      columns: input.request.columns,
    };
    const nextJson = JSON.stringify(nextPayload);

    const audit = auditStatement({
      accountId: input.actor.id,
      action: 'ui_setting.list_columns.save',
      entityType: 'system_setting',
      entityId: input.actor.id,
      before: beforeJson,
      after: nextPayload,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });

    const upsertSql = existing
      ? `UPDATE system_setting
         SET value_json = ?, description = ?, updated_by_account_id = ?, updated_at = ?
         WHERE key = ?`
      : `INSERT INTO system_setting (value_json, description, updated_by_account_id, updated_at, key)
         VALUES (?, ?, ?, ?, ?)`;

    const writeStmt = this.db
      .prepare(upsertSql)
      .bind(nextJson, desc, input.actor.id, input.now, key);

    const auditStmt = this.db.prepare(audit.sql).bind(...audit.params);

    await this.db.batch([writeStmt, auditStmt]);

    return {
      listId: input.listId,
      version: nextVersion,
      columns: input.request.columns,
      updatedAt: input.now,
      updatedBy: input.actor.display_name,
    };
  }
}
