import { inspectMergeRelations, mergeRowAudit } from '../../db/transaction/merge-audit';
import { normalizeName, type OrganizationImportance, type OrganizationType } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import { ancestorPath, wouldCreateParentCycle } from '../../lib/tree';
import { sha256Hex } from '../../lib/crypto';
import {
  auditStatement,
  guardedAuditStatement,
  auditObjectSql,
} from '../../db/transaction/audit-and-settings';
import { isUniqueConstraintFailure, runGuardedBatch } from '../../db/transaction/guarded-batch';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  OrganizationRepository,
  type OrganizationUnitRow,
} from '../../db/repositories/organization.repository';

export function toPublicOrganization(
  row: OrganizationUnitRow,
  path: string[],
  extras?: { currentAffiliationCount?: number },
) {
  return {
    id: row.id,
    parentId: row.parent_id,
    type: row.type as OrganizationType,
    name: row.name,
    shortName: row.short_name,
    province: row.province,
    city: row.city,
    address: row.address,
    website: row.website,
    importance: row.importance as OrganizationImportance,
    isInternal: row.is_internal === 1,
    ownerAccountId: row.owner_account_id,
    remark: row.remark,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    path,
    hasChildren: row.has_children === 1,
    topicCount: row.topic_count ?? 0,
    contactCount: row.contact_count ?? 0,
    ...extras,
  };
}

const AUDIT_COLUMNS = {
  name: 'name',
  parentId: 'parent_id',
  type: 'type',
  shortName: 'short_name',
  province: 'province',
  city: 'city',
  address: 'address',
  website: 'website',
  importance: 'importance',
  isInternal: 'is_internal',
  ownerAccountId: 'owner_account_id',
  remark: 'remark',
  archivedAt: 'archived_at',
  archivedByAccountId: 'archived_by_account_id',
  rowVersion: 'row_version',
};
function safeSnapshot(row: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(AUDIT_COLUMNS).map(([key, column]) => [key, row[column]]),
  );
}
function storedSnapshot() {
  return auditObjectSql(
    Object.fromEntries(
      Object.entries(AUDIT_COLUMNS).map(([key, column]) => [key, { sql: `ou.${column}` }]),
    ),
  );
}

export class OrganizationService {
  constructor(private readonly db: D1Database) {}

  private async maps() {
    const rows = await new OrganizationRepository(this.db).listParents();
    return {
      parentOf: new Map(rows.map((row) => [row.id, row.parent_id])),
      nameOf: new Map(rows.map((row) => [row.id, row.name])),
    };
  }

  private async withPath(rows: OrganizationUnitRow[]) {
    const paths = await new OrganizationRepository(this.db).pathsFor(rows.map((row) => row.id));
    return rows.map((row) => toPublicOrganization(row, paths.get(row.id) ?? [row.name]));
  }

  async roots(includeArchived: boolean) {
    const rows = await new OrganizationRepository(this.db).roots(includeArchived);
    return rows.map((row) => toPublicOrganization(row, [row.name]));
  }

  async children(parentId: number, includeArchived: boolean) {
    const repo = new OrganizationRepository(this.db);
    const [parentPathMap, rows] = await Promise.all([
      repo.pathsFor([parentId]),
      repo.children(parentId, includeArchived),
    ]);
    const parentPath = parentPathMap.get(parentId);
    if (!parentPath) {
      throw new AppError('NOT_FOUND', '找不到这个机构。请返回列表刷新后再打开。');
    }
    return rows.map((row) => toPublicOrganization(row, [...parentPath, row.name]));
  }

  async search(input: Parameters<OrganizationRepository['search']>[0] & { limit: number }) {
    const rows = await new OrganizationRepository(this.db).search(input);
    const hasMore = rows.length > input.limit;
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows;
    const items = await this.withPath(pageRows);
    const last = pageRows.at(-1);
    return {
      items,
      page: {
        cursor:
          input.cursorId && input.cursorName ? `${input.cursorName}\t${input.cursorId}` : null,
        nextCursor: hasMore && last ? `${last.name}\t${last.id}` : null,
        limit: input.limit,
      },
    };
  }

  async get(id: number) {
    const repo = new OrganizationRepository(this.db);
    const row = await repo.findById(id);
    if (!row) {
      throw new AppError('NOT_FOUND', '找不到这个机构。请返回列表刷新后再打开。');
    }
    const [children, aliases, topicIds, currentAffiliationCount, ancestorRows] = await Promise.all([
      repo.children(id, false),
      repo.aliases(id),
      repo.topicIds(id),
      repo.countCurrentAffiliations(id),
      repo.ancestors(id),
    ]);
    const paths = await repo.pathsFor([
      id,
      ...children.map((child) => child.id),
      ...ancestorRows.map((item) => item.id),
    ]);
    return {
      ...toPublicOrganization(row, paths.get(id) ?? [row.name], { currentAffiliationCount }),
      aliases: aliases.map((item) => ({
        id: item.id,
        alias: item.alias,
        createdAt: item.created_at,
      })),
      topicIds,
      ancestors: ancestorRows.map((item) =>
        toPublicOrganization(item, paths.get(item.id) ?? [item.name]),
      ),
      children: children.map((child) =>
        toPublicOrganization(child, paths.get(child.id) ?? [child.name]),
      ),
    };
  }

  private async assertSimilar(
    parentId: number | null,
    normalizedName: string,
    confirmSimilar: boolean | undefined,
    exceptId?: number,
  ) {
    const similar = await new OrganizationRepository(this.db).similarSiblings(
      parentId,
      normalizedName,
      exceptId,
    );
    if (similar.length > 0 && !confirmSimilar) {
      throw new AppError('VALIDATION_ERROR', '同级存在近似名称，请确认后保存', {
        confirmSimilar: 'true',
        similarNames: similar.map((item) => item.name).join('、'),
        similarIds: similar.map((item) => String(item.id)).join(','),
      });
    }
  }

  async create(input: {
    actor: AccountRow;
    parentId?: number | null;
    type?: OrganizationType;
    name?: string;
    shortName?: string | null;
    province?: string | null;
    city?: string | null;
    address?: string | null;
    website?: string | null;
    importance?: OrganizationImportance;
    isInternal?: boolean;
    ownerAccountId?: number | null;
    remark?: string | null;
    confirmSimilar?: boolean;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new OrganizationRepository(this.db);
    const parentId = input.parentId ?? null;
    if (parentId !== null) {
      const parent = await repo.findById(parentId);
      if (!parent || parent.archived_at) {
        throw new AppError('NOT_FOUND', '所选上级机构不存在或已归档，请重新选择');
      }
    }
    const displayName = defaultText(input.name, '未命名机构');
    const orgType = input.type ?? 'other';
    const normalizedName = normalizeName(displayName);
    if (!normalizedName) {
      throw new AppError('VALIDATION_ERROR', '请填写有效的机构名称', { name: '请填写有效名称' });
    }
    await this.assertSimilar(parentId, normalizedName, input.confirmSimilar);
    const insert = this.db
      .prepare(
        `INSERT INTO organization_unit (
          parent_id, type, name, short_name, normalized_name, province, city, address, website,
          importance, is_internal, owner_account_id, remark, row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .bind(
        parentId,
        orgType,
        displayName,
        input.shortName?.trim() || null,
        normalizedName,
        input.province?.trim() || null,
        input.city?.trim() || null,
        input.address?.trim() || null,
        input.website?.trim() || null,
        input.importance ?? 'normal',
        input.isInternal ? 1 : 0,
        input.ownerAccountId ?? input.actor.id,
        input.remark?.trim() || null,
        input.now,
        input.now,
      );
    const audit = auditStatement({
      accountId: input.actor.id,
      action: 'organization.create',
      entityType: 'organization_unit',
      entityId: { sql: 'ou.id', params: [] },
      after: storedSnapshot(),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      rowSource: { sql: 'FROM organization_unit ou WHERE ou.id = last_insert_rowid()', params: [] },
    });
    const results = await this.db.batch([insert, this.db.prepare(audit.sql).bind(...audit.params)]);
    const created = await repo.findById(Number(results[0]!.meta.last_row_id));
    if (!created) throw new AppError('INTERNAL_ERROR', '机构没有创建成功，请稍后重试');
    const [publicOrg] = await this.withPath([created]);
    if (!publicOrg) {
      throw new AppError('INTERNAL_ERROR', '机构没有创建成功，请稍后重试');
    }
    return publicOrg;
  }

  async patch(input: {
    actor: AccountRow;
    id: number;
    parentId?: number | null;
    type?: OrganizationType;
    name?: string;
    shortName?: string | null;
    province?: string | null;
    city?: string | null;
    address?: string | null;
    website?: string | null;
    importance?: OrganizationImportance;
    isInternal?: boolean;
    ownerAccountId?: number | null;
    remark?: string | null;
    confirmSimilar?: boolean;
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new OrganizationRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个机构。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const name = input.name?.trim() ?? current.name;
    const normalizedName = normalizeName(name);
    if (!normalizedName) {
      throw new AppError('VALIDATION_ERROR', '请填写有效的机构名称', { name: '请填写有效名称' });
    }
    await this.assertSimilar(current.parent_id, normalizedName, input.confirmSimilar, current.id);
    const update = this.db
      .prepare(
        `UPDATE organization_unit SET
           type = ?, name = ?, short_name = ?, normalized_name = ?, province = ?, city = ?,
           address = ?, website = ?, importance = ?, is_internal = ?, owner_account_id = ?,
           remark = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        input.type ?? current.type,
        name,
        input.shortName === undefined ? current.short_name : input.shortName?.trim() || null,
        normalizedName,
        input.province === undefined ? current.province : input.province?.trim() || null,
        input.city === undefined ? current.city : input.city?.trim() || null,
        input.address === undefined ? current.address : input.address?.trim() || null,
        input.website === undefined ? current.website : input.website?.trim() || null,
        input.importance ?? current.importance,
        input.isInternal === undefined ? current.is_internal : input.isInternal ? 1 : 0,
        input.ownerAccountId === undefined ? current.owner_account_id : input.ownerAccountId,
        input.remark === undefined ? current.remark : input.remark?.trim() || null,
        input.now,
        input.id,
        input.rowVersion,
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'organization.update',
      entityType: 'organization_unit',
      entityId: input.id,
      before: safeSnapshot(current as unknown as Record<string, unknown>),
      after: storedSnapshot(),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN organization_unit ou ON ou.id = ?',
        params: [input.id],
      },
    });
    await runGuardedBatch(this.db, [update, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.get(input.id);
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
    const repo = new OrganizationRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个机构。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (input.parentId !== null) {
      const parent = await repo.findById(input.parentId);
      if (!parent || parent.archived_at) {
        throw new AppError('NOT_FOUND', '所选上级机构不存在或已归档，请重新选择');
      }
    }
    const { parentOf, nameOf } = await this.maps();
    if (wouldCreateParentCycle(input.id, input.parentId, parentOf)) {
      throw new AppError('TREE_CYCLE', '不能把机构挪到自己或下级下面。请换一个上级');
    }
    const fromPath = ancestorPath(input.id, parentOf, nameOf);
    const update = this.db
      .prepare(
        `UPDATE organization_unit SET parent_id = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(input.parentId, input.now, input.id, input.rowVersion);
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'organization.move',
      entityType: 'organization_unit',
      entityId: input.id,
      before: safeSnapshot(current as unknown as Record<string, unknown>),
      after: storedSnapshot(),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: {
        sql: `changes()=1 AND (? IS NULL OR EXISTS(SELECT 1 FROM organization_unit WHERE id=? AND archived_at IS NULL)) AND NOT EXISTS(WITH RECURSIVE ancestors(id,parent_id) AS (SELECT id,parent_id FROM organization_unit WHERE id=? UNION SELECT p.id,p.parent_id FROM organization_unit p JOIN ancestors a ON p.id=a.parent_id) SELECT 1 FROM ancestors WHERE id=?)`,
        params: [input.parentId, input.parentId, input.parentId, input.id],
      },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN organization_unit ou ON ou.id = ?',
        params: [input.id],
      },
    });
    await runGuardedBatch(this.db, [update, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.get(input.id);
  }

  async archive(input: {
    actor: AccountRow;
    id: number;
    rowVersion: number;
    confirmAffiliations?: boolean;
    restore: boolean;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new OrganizationRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个机构。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (!input.restore) {
      const childCount = await repo.countUnarchivedChildren(input.id);
      if (childCount > 0) {
        throw new AppError(
          'ACTIVE_CHILDREN_EXIST',
          `下面还有 ${childCount} 个未归档的下级机构，请先归档下级，再归档这一级`,
          {
            childCount: String(childCount),
          },
        );
      }
      const affiliations = await repo.countCurrentAffiliations(input.id);
      if (affiliations > 0 && !input.confirmAffiliations) {
        throw new AppError('VALIDATION_ERROR', '仍有未结束任职，确认后才能归档', {
          confirmAffiliations: 'true',
          affiliationCount: String(affiliations),
        });
      }
    }
    const update = this.db
      .prepare(
        `UPDATE organization_unit SET
           archived_at = ?, archived_by_account_id = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        input.restore ? null : input.now,
        input.restore ? null : input.actor.id,
        input.now,
        input.id,
        input.rowVersion,
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: input.restore ? 'organization.restore' : 'organization.archive',
      entityType: 'organization_unit',
      entityId: input.id,
      before: safeSnapshot(current as unknown as Record<string, unknown>),
      after: storedSnapshot(),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: {
        sql: `changes()=1 ${input.restore ? '' : `AND NOT EXISTS(SELECT 1 FROM organization_unit WHERE parent_id=? AND archived_at IS NULL) ${input.confirmAffiliations ? '' : 'AND NOT EXISTS(SELECT 1 FROM contact_affiliation WHERE organization_unit_id=? AND end_date IS NULL)'}`}`,
        params: input.restore ? [] : input.confirmAffiliations ? [input.id] : [input.id, input.id],
      },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN organization_unit ou ON ou.id = ?',
        params: [input.id],
      },
    });
    await runGuardedBatch(this.db, [update, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.get(input.id);
  }

  async addAlias(input: {
    actor: AccountRow;
    id: number;
    alias: string;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const current = await new OrganizationRepository(this.db).findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个机构。请返回列表刷新后再打开。');
    }
    const normalized = normalizeName(input.alias);
    if (!normalized) {
      throw new AppError('VALIDATION_ERROR', '请填写有效的别名');
    }
    try {
      await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO organization_alias (organization_unit_id, alias, normalized_alias, created_at)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(input.id, input.alias.trim(), normalized, input.now),
        (() => {
          const audit = guardedAuditStatement({
            accountId: input.actor.id,
            action: 'organization.alias_add',
            entityType: 'organization_unit',
            entityId: input.id,
            after: auditObjectSql({
              aliasId: { sql: 'oa.id' },
              alias: { sql: 'oa.alias' },
              organizationUnitId: { sql: 'oa.organization_unit_id' },
            }),
            requestId: input.requestId,
            ipHash: input.ipHash,
            createdAt: input.now,
            guards: [],
            requireCondition: { sql: 'changes() = 1', params: [] },
            rowSource: {
              sql: 'FROM (SELECT 1) seed LEFT JOIN organization_alias oa ON oa.id = last_insert_rowid()',
              params: [],
            },
          });
          return this.db.prepare(audit.sql).bind(...audit.params);
        })(),
      ]);
    } catch (error) {
      if (isUniqueConstraintFailure(error, 'organization_alias')) {
        throw new AppError('VALIDATION_ERROR', '这个别名已经有了，请换一个');
      }
      throw error;
    }
    return this.get(input.id);
  }

  async removeAlias(input: {
    actor: AccountRow;
    id: number;
    aliasId: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const existing = await this.db
      .prepare('SELECT * FROM organization_alias WHERE id = ? AND organization_unit_id = ?')
      .bind(input.aliasId, input.id)
      .first<{ alias: string }>();
    if (!existing) {
      throw new AppError('NOT_FOUND', '找不到这个别名。请刷新后再试。');
    }
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'organization.alias_remove',
      entityType: 'organization_unit',
      entityId: input.id,
      before: { aliasId: input.aliasId, alias: existing.alias, organizationUnitId: input.id },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
    });
    await runGuardedBatch(this.db, [
      this.db
        .prepare('DELETE FROM organization_alias WHERE id = ? AND organization_unit_id = ?')
        .bind(input.aliasId, input.id),
      this.db.prepare(audit.sql).bind(...audit.params),
    ]);
    return this.get(input.id);
  }

  async replaceTopics(input: {
    actor: AccountRow;
    id: number;
    topicIds: number[];
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const current = await new OrganizationRepository(this.db).findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个机构。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const oldTopicIds = await new OrganizationRepository(this.db).topicIds(input.id);
    const uniqueIds = [...new Set(input.topicIds)];
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare('DELETE FROM organization_topic WHERE organization_unit_id = ?')
        .bind(input.id),
    ];
    for (const topicId of uniqueIds) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO organization_topic (organization_unit_id, research_topic_id, created_at, created_by_account_id)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(input.id, topicId, input.now, input.actor.id),
      );
    }
    let versionUpdateIndex = statements.length;
    statements.push(
      this.db
        .prepare(
          `UPDATE organization_unit SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?`,
        )
        .bind(input.now, input.id, input.rowVersion),
    );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'organization.topics',
      entityType: 'organization_unit',
      entityId: input.id,
      before: { topicIds: oldTopicIds, rowVersion: current.row_version },
      after: { topicIds: uniqueIds, rowVersion: current.row_version + 1 },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'organization_unit', id: input.id, expectedRowVersion: input.rowVersion }],
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    versionUpdateIndex += 1;

    const results = await runGuardedBatch(this.db, statements);
    if ((results[versionUpdateIndex]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '研究方向没有保存成功，请刷新后再试');
    }
    return this.get(input.id);
  }

  async mergePreview(sourceId: number, targetId: number) {
    return (await this.mergeInspection(sourceId, targetId)).preview;
  }

  private async mergeInspection(sourceId: number, targetId: number) {
    const repo = new OrganizationRepository(this.db);
    const source = await repo.findById(sourceId);
    const target = await repo.findById(targetId);
    if (!source || !target) {
      throw new AppError('NOT_FOUND', '找不到这个机构。请返回列表刷新后再打开。');
    }
    if (sourceId === targetId) {
      throw new AppError('VALIDATION_ERROR', '不能和自己合并，请选择另一个机构');
    }
    const [aliasCount, affiliationCount, topicCount, childCount] = await Promise.all([
      this.db
        .prepare('SELECT COUNT(*) AS count FROM organization_alias WHERE organization_unit_id = ?')
        .bind(sourceId)
        .first<{ count: number }>(),
      this.db
        .prepare('SELECT COUNT(*) AS count FROM contact_affiliation WHERE organization_unit_id = ?')
        .bind(sourceId)
        .first<{ count: number }>(),
      this.db
        .prepare('SELECT COUNT(*) AS count FROM organization_topic WHERE organization_unit_id = ?')
        .bind(sourceId)
        .first<{ count: number }>(),
      repo.countUnarchivedChildren(sourceId),
    ]);
    const summary = {
      sourceId,
      targetId,
      sourceRowVersion: source.row_version,
      targetRowVersion: target.row_version,
      aliasCount: aliasCount?.count ?? 0,
      affiliationCount: affiliationCount?.count ?? 0,
      topicCount: topicCount?.count ?? 0,
      childCount: childCount,
    };
    const relations = await inspectMergeRelations(this.db, 'organization_unit', sourceId, targetId);
    const previewHash = await sha256Hex(
      JSON.stringify({ summary, relations: relations.signatures }),
    );
    return {
      preview: { ...summary, previewHash, sourceName: source.name, targetName: target.name },
      source,
      target,
      relations,
    };
  }

  async merge(input: {
    actor: AccountRow;
    sourceId: number;
    targetId: number;
    rowVersion: number;
    targetRowVersion: number;
    previewHash: string;
    reason: string;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const { preview, source, target, relations } = await this.mergeInspection(
      input.sourceId,
      input.targetId,
    );
    if (
      preview.previewHash !== input.previewHash ||
      preview.sourceRowVersion !== input.rowVersion ||
      preview.targetRowVersion !== input.targetRowVersion
    ) {
      throw new AppError('STALE_WRITE', '合并预览已过期，请重新预览后再合并');
    }
    // 合并会把来源的下级改挂到目标下；若目标是来源自身或其下级，会形成父子环。
    const { parentOf } = await this.maps();
    if (wouldCreateParentCycle(input.sourceId, input.targetId, parentOf)) {
      throw new AppError('TREE_CYCLE', '不能把机构合并到它自己或它的下级下面。请换一个目标机构');
    }
    const operationId = crypto.randomUUID();
    const provenance = {
      accountId: input.actor.id,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    };
    const row = (
      table: Parameters<typeof mergeRowAudit>[3],
      action: Parameters<typeof mergeRowAudit>[4],
      where: string,
      params: unknown[],
      overrides: Parameters<typeof mergeRowAudit>[7] = {},
    ) => mergeRowAudit(this.db, provenance, operationId, table, action, where, params, overrides);
    const statements: D1PreparedStatement[] = [
      row(
        'organization_alias',
        'remove',
        'r.organization_unit_id=? AND EXISTS(SELECT 1 FROM organization_alias t WHERE t.organization_unit_id=? AND t.normalized_alias=r.normalized_alias)',
        [input.sourceId, input.targetId],
        {
          mergedIntoAliasId: {
            sql: '(SELECT t.id FROM organization_alias t WHERE t.organization_unit_id=? AND t.normalized_alias=r.normalized_alias)',
            params: [input.targetId],
          },
        },
      ),
      this.db
        .prepare(
          `DELETE FROM organization_alias WHERE id IN (
             SELECT s.id FROM organization_alias s
             WHERE s.organization_unit_id = ?
               AND s.normalized_alias IN (
                 SELECT t.normalized_alias FROM organization_alias t WHERE t.organization_unit_id = ?
               )
           )`,
        )
        .bind(input.sourceId, input.targetId),
      row('organization_alias', 'move', 'r.organization_unit_id=?', [input.sourceId], {
        organizationUnitId: { sql: '?', params: [input.targetId] },
      }),
      this.db
        .prepare(
          'UPDATE organization_alias SET organization_unit_id = ? WHERE organization_unit_id = ?',
        )
        .bind(input.targetId, input.sourceId),
      row(
        'organization_topic',
        'remove',
        'r.organization_unit_id=? AND EXISTS(SELECT 1 FROM organization_topic t WHERE t.organization_unit_id=? AND t.research_topic_id=r.research_topic_id)',
        [input.sourceId, input.targetId],
        {
          mergedIntoOrganizationUnitId: { sql: '?', params: [input.targetId] },
          researchTopicId: { sql: 'r.research_topic_id' },
        },
      ),
      this.db
        .prepare(
          `DELETE FROM organization_topic WHERE organization_unit_id = ? AND research_topic_id IN (
             SELECT research_topic_id FROM (
               SELECT research_topic_id FROM organization_topic WHERE organization_unit_id = ?
             )
           )`,
        )
        .bind(input.sourceId, input.targetId),
      row('organization_topic', 'move', 'r.organization_unit_id=?', [input.sourceId], {
        organizationUnitId: { sql: '?', params: [input.targetId] },
      }),
      this.db
        .prepare(
          'UPDATE organization_topic SET organization_unit_id = ? WHERE organization_unit_id = ?',
        )
        .bind(input.targetId, input.sourceId),
      row(
        'contact_affiliation',
        'remove',
        "r.organization_unit_id=? AND EXISTS(SELECT 1 FROM contact_affiliation t WHERE t.organization_unit_id=? AND t.contact_id=r.contact_id AND IFNULL(t.start_date,'')=IFNULL(r.start_date,''))",
        [input.sourceId, input.targetId],
        {
          mergedIntoAffiliationId: {
            sql: "(SELECT t.id FROM contact_affiliation t WHERE t.organization_unit_id=? AND t.contact_id=r.contact_id AND IFNULL(t.start_date,'')=IFNULL(r.start_date,'') ORDER BY t.id LIMIT 1)",
            params: [input.targetId],
          },
        },
      ),
      this.db
        .prepare(
          `DELETE FROM contact_affiliation WHERE id IN (
             SELECT s.id FROM contact_affiliation s
             JOIN contact_affiliation t
               ON t.organization_unit_id = ?
              AND t.contact_id = s.contact_id
              AND IFNULL(t.start_date, '') = IFNULL(s.start_date, '')
             WHERE s.organization_unit_id = ?
           )`,
        )
        .bind(input.targetId, input.sourceId),
      row('contact_affiliation', 'move', 'r.organization_unit_id=?', [input.sourceId], {
        organizationUnitId: { sql: '?', params: [input.targetId] },
      }),
      this.db
        .prepare(
          'UPDATE contact_affiliation SET organization_unit_id = ? WHERE organization_unit_id = ?',
        )
        .bind(input.targetId, input.sourceId),
      row('organization_unit', 'move', 'r.parent_id=?', [input.sourceId], {
        parentId: { sql: '?', params: [input.targetId] },
        updatedAt: { sql: '?', params: [input.now] },
        rowVersion: { sql: 'r.row_version+1' },
      }),
      this.db
        .prepare(
          'UPDATE organization_unit SET parent_id=?,updated_at=?,row_version=row_version+1 WHERE parent_id=?',
        )
        .bind(input.targetId, input.now, input.sourceId),
    ];
    let sourceArchiveIndex = statements.length;
    statements.push(
      this.db
        .prepare(
          `UPDATE organization_unit SET
             archived_at = ?, archived_by_account_id = ?, updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ?`,
        )
        .bind(input.now, input.actor.id, input.now, input.sourceId, input.rowVersion),
    );
    let targetBumpIndex = statements.length;
    statements.push(
      this.db
        .prepare(
          `UPDATE organization_unit SET updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ?`,
        )
        .bind(input.now, input.targetId, input.targetRowVersion),
    );
    statements.push(
      this.db
        .prepare(
          `INSERT INTO entity_merge_map (
             entity_type, source_id, target_id, reason, merged_by_account_id, merged_at
           ) VALUES ('organization_unit', ?, ?, ?, ?, ?)`,
        )
        .bind(input.sourceId, input.targetId, input.reason, input.actor.id, input.now),
    );
    statements.push(
      row('entity_merge_map', 'create', 'r.id=last_insert_rowid() AND changes()=1', []),
    );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'organization.merge',
      entityType: 'organization_unit',
      entityId: input.targetId,
      before: {
        source: { id: source.id, ...safeSnapshot(source as unknown as Record<string, unknown>) },
        target: { id: target.id, ...safeSnapshot(target as unknown as Record<string, unknown>) },
      },
      after: {
        source: {
          id: source.id,
          ...safeSnapshot(source as unknown as Record<string, unknown>),
          archivedAt: input.now,
          archivedByAccountId: input.actor.id,
          rowVersion: input.rowVersion + 1,
        },
        target: {
          id: target.id,
          ...safeSnapshot(target as unknown as Record<string, unknown>),
          rowVersion: input.targetRowVersion + 1,
        },
      },
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: {
        operationId,
        affectedEntities: [{ entityType: 'organization_unit', entityId: input.sourceId }],
      },
      requireCondition: {
        sql: `(${relations.condition.sql}) AND EXISTS(SELECT 1 FROM organization_unit WHERE id=? AND archived_at IS NULL) AND EXISTS(SELECT 1 FROM organization_unit WHERE id=? AND archived_at IS NULL) AND NOT EXISTS(WITH RECURSIVE descendants(id) AS (SELECT id FROM organization_unit WHERE id=? UNION SELECT child.id FROM organization_unit child JOIN descendants d ON child.parent_id=d.id) SELECT 1 FROM descendants WHERE id=?)`,
        params: [
          ...relations.condition.params,
          input.sourceId,
          input.targetId,
          input.sourceId,
          input.targetId,
        ],
      },
      guards: [
        { table: 'organization_unit', id: input.sourceId, expectedRowVersion: input.rowVersion },
        {
          table: 'organization_unit',
          id: input.targetId,
          expectedRowVersion: input.targetRowVersion,
        },
      ],
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    sourceArchiveIndex += 1;
    targetBumpIndex += 1;

    const results = await runGuardedBatch(this.db, statements);
    if (
      (results[sourceArchiveIndex]?.meta.changes ?? 0) === 0 ||
      (results[targetBumpIndex]?.meta.changes ?? 0) === 0
    ) {
      throw new AppError('INTERNAL_ERROR', '合并没有完成，请刷新后再试');
    }
    return this.get(input.targetId);
  }
}
