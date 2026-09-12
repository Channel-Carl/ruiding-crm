import { normalizeName, type ResearchTopicPublic } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import { ancestorPath, wouldCreateParentCycle } from '../../lib/tree';
import { auditStatement } from '../../db/transaction/audit-and-settings';
import { isUniqueConstraintFailure } from '../../db/transaction/guarded-batch';
import {
  ResearchTopicRepository,
  type ResearchTopicRow,
} from '../../db/repositories/research-topic.repository';
import type { AccountRow } from '../../db/repositories/account.repository';

function toNode(
  row: ResearchTopicRow,
  parentOf: Map<number, number | null>,
  nameOf: Map<number, string>,
  children: ResearchTopicPublic[],
): ResearchTopicPublic {
  return {
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    isActive: row.is_active === 1,
    sortOrder: row.sort_order,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    path: ancestorPath(row.id, parentOf, nameOf),
    children,
  };
}

export class ResearchTopicService {
  constructor(private readonly db: D1Database) {}

  async tree(includeInactive: boolean): Promise<ResearchTopicPublic[]> {
    const rows = await new ResearchTopicRepository(this.db).listAll();
    const parentOf = new Map(rows.map((row) => [row.id, row.parent_id]));
    const nameOf = new Map(rows.map((row) => [row.id, row.name]));
    const visible = includeInactive ? rows : rows.filter((row) => row.is_active === 1);
    const visibleIds = new Set(visible.map((row) => row.id));
    const byParent = new Map<number | 'root', ResearchTopicRow[]>();
    for (const row of visible) {
      const parentKey =
        row.parent_id !== null && visibleIds.has(row.parent_id) ? row.parent_id : 'root';
      const list = byParent.get(parentKey) ?? [];
      list.push(row);
      byParent.set(parentKey, list);
    }

    const build = (parentKey: number | 'root'): ResearchTopicPublic[] =>
      (byParent.get(parentKey) ?? []).map((row) => toNode(row, parentOf, nameOf, build(row.id)));

    return build('root');
  }

  async create(input: {
    actor: AccountRow;
    name?: string;
    parentId?: number | null;
    sortOrder?: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const displayName = defaultText(input.name, '未命名方向');
    const normalizedName = normalizeName(displayName);
    if (!normalizedName) {
      throw new AppError('VALIDATION_ERROR', '请填写有效的研究方向名称', { name: '请填写有效名称' });
    }
    const repo = new ResearchTopicRepository(this.db);
    const existing = await repo.findByNormalizedName(normalizedName);
    if (existing) {
      throw new AppError('DUPLICATE_TOPIC', `已有相同研究方向「${existing.name}」，请换一个名称或打开已有方向`, {
        existingId: String(existing.id),
        existingName: existing.name,
      });
    }
    const parentId = input.parentId ?? null;
    if (parentId !== null) {
      const parent = await repo.findById(parentId);
      if (!parent) {
        throw new AppError('NOT_FOUND', '所选上级研究方向不存在，请重新选择');
      }
    }
    const sortOrder = input.sortOrder ?? 0;
    try {
      await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO research_topic (
              parent_id, name, normalized_name, is_active, sort_order, row_version, created_at, updated_at
            ) VALUES (?, ?, ?, 1, ?, 1, ?, ?)`,
          )
          .bind(parentId, displayName, normalizedName, sortOrder, input.now, input.now),
        this.db
          .prepare(
            auditStatement({
              accountId: input.actor.id,
              action: 'research_topic.create',
              entityType: 'research_topic',
              entityId: null,
              after: { name: displayName, parentId, sortOrder },
              requestId: input.requestId,
              ipHash: input.ipHash,
              createdAt: input.now,
            }).sql,
          )
          .bind(
            ...auditStatement({
              accountId: input.actor.id,
              action: 'research_topic.create',
              entityType: 'research_topic',
              entityId: null,
              after: { name: displayName, parentId, sortOrder },
              requestId: input.requestId,
              ipHash: input.ipHash,
              createdAt: input.now,
            }).params,
          ),
      ]);
    } catch (error) {
      if (isUniqueConstraintFailure(error, 'research_topic')) {
        const dup = await repo.findByNormalizedName(normalizedName);
        throw new AppError('DUPLICATE_TOPIC', `已有相同研究方向「${dup?.name ?? displayName}」，请换一个名称或打开已有方向`, {
          existingId: dup ? String(dup.id) : '',
          existingName: dup?.name ?? '',
        });
      }
      throw error;
    }
    const created = await repo.findByNormalizedName(normalizedName);
    if (!created) {
      throw new AppError('INTERNAL_ERROR', '研究方向没有创建成功，请稍后重试');
    }
    await this.db
      .prepare('UPDATE audit_log SET entity_id = ? WHERE request_id = ? AND action = ? AND entity_id IS NULL')
      .bind(created.id, input.requestId, 'research_topic.create')
      .run();
    return created.id;
  }

  async patch(input: {
    actor: AccountRow;
    id: number;
    name?: string;
    sortOrder?: number;
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new ResearchTopicRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个研究方向。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const name = input.name?.trim() ?? current.name;
    const normalizedName = normalizeName(name);
    if (!normalizedName) {
      throw new AppError('VALIDATION_ERROR', '请填写有效的研究方向名称', { name: '请填写有效名称' });
    }
    const clash = await repo.findByNormalizedName(normalizedName);
    if (clash && clash.id !== current.id) {
      throw new AppError('DUPLICATE_TOPIC', `已有相同研究方向「${clash.name}」，请换一个名称或打开已有方向`, {
        existingId: String(clash.id),
        existingName: clash.name,
      });
    }
    const sortOrder = input.sortOrder ?? current.sort_order;
    const result = await this.db
      .prepare(
        `UPDATE research_topic SET name = ?, normalized_name = ?, sort_order = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(name, normalizedName, sortOrder, input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action: 'research_topic.update',
          entityType: 'research_topic',
          entityId: current.id,
          before: { name: current.name, sortOrder: current.sort_order },
          after: { name, sortOrder },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action: 'research_topic.update',
          entityType: 'research_topic',
          entityId: current.id,
          before: { name: current.name, sortOrder: current.sort_order },
          after: { name, sortOrder },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    return { ok: true };
  }

  async setActive(input: {
    actor: AccountRow;
    id: number;
    isActive: boolean;
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new ResearchTopicRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个研究方向。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const result = await this.db
      .prepare(
        `UPDATE research_topic SET is_active = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(input.isActive ? 1 : 0, input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const action = input.isActive ? 'research_topic.activate' : 'research_topic.deactivate';
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action,
          entityType: 'research_topic',
          entityId: current.id,
          before: { isActive: current.is_active === 1 },
          after: { isActive: input.isActive },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action,
          entityType: 'research_topic',
          entityId: current.id,
          before: { isActive: current.is_active === 1 },
          after: { isActive: input.isActive },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    return { ok: true };
  }

  async move(input: {
    actor: AccountRow;
    id: number;
    parentId: number | null;
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new ResearchTopicRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个研究方向。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (input.parentId !== null) {
      const parent = await repo.findById(input.parentId);
      if (!parent) {
        throw new AppError('NOT_FOUND', '所选上级研究方向不存在，请重新选择');
      }
    }
    const rows = await repo.listAll();
    const parentOf = new Map(rows.map((row) => [row.id, row.parent_id]));
    const nameOf = new Map(rows.map((row) => [row.id, row.name]));
    if (wouldCreateParentCycle(input.id, input.parentId, parentOf)) {
      throw new AppError('TREE_CYCLE', '不能把研究方向挪到自己或下级下面。请换一个上级。');
    }
    const fromPath = ancestorPath(input.id, parentOf, nameOf);
    const toPath =
      input.parentId === null ? [] : ancestorPath(input.parentId, parentOf, nameOf);
    const result = await this.db
      .prepare(
        `UPDATE research_topic SET parent_id = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(input.parentId, input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action: 'research_topic.move',
          entityType: 'research_topic',
          entityId: current.id,
          before: { parentId: current.parent_id, path: fromPath },
          after: { parentId: input.parentId, path: [...toPath, current.name] },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action: 'research_topic.move',
          entityType: 'research_topic',
          entityId: current.id,
          before: { parentId: current.parent_id, path: fromPath },
          after: { parentId: input.parentId, path: [...toPath, current.name] },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    return { ok: true };
  }
}
