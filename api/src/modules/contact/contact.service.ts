import { normalizeEmail, normalizePhone } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import { computeDeltaPct } from '../../lib/dashboard-math';
import { ancestorPath } from '../../lib/tree';
import { sha256Hex } from '../../lib/crypto';
import { auditStatement, guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import type { AccountRow } from '../../db/repositories/account.repository';
import { OrganizationRepository } from '../../db/repositories/organization.repository';
import {
  ContactRepository,
  type AffiliationRow,
  type ContactRow,
} from '../../db/repositories/contact.repository';

function assertDateOrder(startDate: string | null | undefined, endDate: string | null | undefined) {
  if (startDate && endDate && endDate < startDate) {
    throw new AppError('VALIDATION_ERROR', '结束日期不能早于开始日期', {
      endDate: '必须不早于开始日期',
    });
  }
}

export class ContactService {
  constructor(private readonly db: D1Database) {}

  private async orgMaps() {
    const rows = await new OrganizationRepository(this.db).listParents();
    return {
      parentOf: new Map(rows.map((row) => [row.id, row.parent_id])),
      nameOf: new Map(rows.map((row) => [row.id, row.name])),
    };
  }

  private toPublic(row: ContactRow, extras?: Record<string, unknown>) {
    return {
      id: row.id,
      name: row.name,
      title: row.title,
      phone: row.phone,
      email: row.email,
      wechat: row.wechat,
      officeAddress: row.office_address,
      profileSummary: row.profile_summary,
      ownerAccountId: row.owner_account_id,
      lastContactAt: row.last_contact_at,
      remark: row.remark,
      rowVersion: row.row_version,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      archivedAt: row.archived_at,
      ...extras,
    };
  }

  private async affiliationPublic(row: AffiliationRow) {
    const { parentOf, nameOf } = await this.orgMaps();
    return {
      id: row.id,
      organizationUnitId: row.organization_unit_id,
      organizationPath: ancestorPath(row.organization_unit_id, parentOf, nameOf),
      position: row.position,
      isPrimary: row.is_primary === 1,
      startDate: row.start_date,
      endDate: row.end_date,
    };
  }

  async list(input: {
    q?: string;
    organizationUnitId?: number;
    includeDescendants?: boolean;
    title?: string;
    topicId?: number;
    ownerAccountId?: number;
    includeArchived: boolean;
    cursorName?: string;
    cursorId?: number;
    page?: number;
    pageSize?: number;
    limit: number;
  }) {
    const repo = new ContactRepository(this.db);
    let organizationIds: number[] | undefined;
    if (input.organizationUnitId) {
      organizationIds = input.includeDescendants
        ? await repo.descendantIds(input.organizationUnitId)
        : [input.organizationUnitId];
    }
    const pageMode = input.page !== undefined;
    const pageSize = pageMode ? (input.pageSize ?? 20) : input.limit;
    const offset = pageMode ? ((input.page ?? 1) - 1) * pageSize : undefined;
    const totalPromise = pageMode
      ? repo.count({
          q: input.q,
          organizationIds,
          title: input.title,
          topicId: input.topicId,
          ownerAccountId: input.ownerAccountId,
          includeArchived: input.includeArchived,
        })
      : Promise.resolve(undefined);
    const rows = await repo.list({
      ...input,
      organizationIds,
      limit: pageSize,
      offset,
    });
    const hasMore = rows.length > pageSize;
    const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
    const contactIds = pageRows.map((row) => row.id);
    const [{ parentOf, nameOf }, affiliations, topicRows, total] = await Promise.all([
      this.orgMaps(),
      repo.affiliationsForContacts(contactIds),
      repo.topicIdsForContacts(contactIds),
      totalPromise,
    ]);
    const affiliationsByContact = new Map<number, AffiliationRow[]>();
    for (const affiliation of affiliations) {
      const list = affiliationsByContact.get(affiliation.contact_id) ?? [];
      list.push(affiliation);
      affiliationsByContact.set(affiliation.contact_id, list);
    }
    const topicIdsByContact = new Map<number, number[]>();
    for (const topic of topicRows) {
      const list = topicIdsByContact.get(topic.contact_id) ?? [];
      list.push(topic.research_topic_id);
      topicIdsByContact.set(topic.contact_id, list);
    }
    const items = pageRows.map((row) => {
      const contactAffiliations = affiliationsByContact.get(row.id) ?? [];
      const primary = contactAffiliations.find((item) => item.is_primary === 1 && !item.end_date);
      return this.toPublic(row, {
        primaryOrganizationPath: primary
          ? ancestorPath(primary.organization_unit_id, parentOf, nameOf)
          : [],
        topicIds: topicIdsByContact.get(row.id) ?? [],
      });
    });
    const last = pageRows.at(-1);
    return {
      items,
      page: {
        cursor:
          input.cursorId && input.cursorName ? `${input.cursorName}\t${input.cursorId}` : null,
        nextCursor: hasMore && last ? `${last.name}\t${last.id}` : null,
        limit: pageSize,
        ...(pageMode
          ? { mode: 'paged' as const, page: input.page ?? 1, pageSize, total: total ?? 0 }
          : {}),
      },
    };
  }

  /** Contact stat cards: current value vs value at the end of the previous month. */
  async stats(nowIso: string) {
    const asOf = nowIso.slice(0, 10);
    const parts = asOf.split('-').map(Number);
    let prevYear = parts[0] ?? 0;
    let prevMonth = (parts[1] ?? 1) - 1;
    if (prevMonth <= 0) {
      prevMonth = 12;
      prevYear -= 1;
    }
    const prevEnd = `${prevYear}-${String(prevMonth).padStart(2, '0')}-${new Date(
      Date.UTC(prevYear, prevMonth, 0),
    ).getUTCDate()}`;
    const counts = await new ContactRepository(this.db).usageCounts(prevEnd);
    const card = (value: number, previousValue: number) => ({
      value,
      previousValue,
      deltaPct: computeDeltaPct(value, previousValue),
    });
    return {
      asOf,
      total: card(counts.totalNow, counts.totalPrev),
      active: card(counts.activeNow, counts.activePrev),
      archived: card(counts.archivedNow, counts.archivedPrev),
    };
  }

  async get(id: number) {
    const repo = new ContactRepository(this.db);
    const row = await repo.findById(id);
    if (!row) {
      throw new AppError('NOT_FOUND', '找不到这个联系人。请返回列表刷新后再打开。');
    }
    const affiliations = await repo.affiliations(id);
    return {
      ...this.toPublic(row, { topicIds: await repo.topicIds(id) }),
      affiliations: await Promise.all(affiliations.map((item) => this.affiliationPublic(item))),
    };
  }

  private async assertDuplicates(
    phoneNormalized: string | null,
    emailNormalized: string | null,
    wechat: string | null,
    confirmDuplicate: boolean | undefined,
    exceptId?: number,
  ) {
    const candidates = await new ContactRepository(this.db).duplicateCandidates({
      phoneNormalized,
      emailNormalized,
      wechat,
      exceptId,
    });
    if (candidates.length > 0 && !confirmDuplicate) {
      throw new AppError('VALIDATION_ERROR', '发现可能重复的联系人，请确认后保存', {
        confirmDuplicate: 'true',
        similarIds: candidates.map((item) => String(item.id)).join(','),
        similarNames: candidates.map((item) => item.name).join('、'),
      });
    }
  }

  async create(input: {
    actor: AccountRow;
    name?: string;
    title?: string | null;
    phone?: string | null;
    email?: string | null;
    wechat?: string | null;
    officeAddress?: string | null;
    profileSummary?: string | null;
    ownerAccountId?: number | null;
    remark?: string | null;
    confirmDuplicate?: boolean;
    affiliation?: {
      organizationUnitId: number;
      position?: string | null;
      isPrimary?: boolean;
      startDate?: string | null;
      endDate?: string | null;
    };
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const displayName = defaultText(input.name, '未命名联系人');
    if (input.affiliation) {
      const org = await new OrganizationRepository(this.db).findById(
        input.affiliation.organizationUnitId,
      );
      if (!org) {
        throw new AppError('NOT_FOUND', '所选任职机构不存在，请重新选择。');
      }
      if (input.affiliation.endDate) {
        throw new AppError('VALIDATION_ERROR', '新建联系人请填写一条还在职的任职（结束日期留空）', {
          affiliation: 'endDate 必须为空',
        });
      }
      assertDateOrder(input.affiliation.startDate, input.affiliation.endDate);
    }
    const phoneNormalized = input.phone ? normalizePhone(input.phone) || null : null;
    const emailNormalized = input.email ? normalizeEmail(input.email) || null : null;
    const wechat = input.wechat?.trim() || null;
    await this.assertDuplicates(phoneNormalized, emailNormalized, wechat, input.confirmDuplicate);
    const inserted = await this.db
      .prepare(
        `INSERT INTO contact (
          name, title, phone, phone_normalized, email, email_normalized, wechat, office_address,
          profile_summary, owner_account_id, last_contact_at, remark, row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?)`,
      )
      .bind(
        displayName,
        input.title?.trim() || null,
        input.phone?.trim() || null,
        phoneNormalized,
        input.email?.trim() || null,
        emailNormalized,
        wechat,
        input.officeAddress?.trim() || null,
        input.profileSummary?.trim() || null,
        input.ownerAccountId ?? input.actor.id,
        input.remark?.trim() || null,
        input.now,
        input.now,
      )
      .run();
    const contactId = Number(inserted.meta.last_row_id);
    if (input.affiliation) {
      await this.db
        .prepare(
          `INSERT INTO contact_affiliation (
            contact_id, organization_unit_id, position, is_primary, start_date, end_date, created_at, updated_at
          ) VALUES (?, ?, ?, 1, ?, NULL, ?, ?)`,
        )
        .bind(
          contactId,
          input.affiliation.organizationUnitId,
          input.affiliation.position?.trim() || null,
          input.affiliation.startDate ?? null,
          input.now,
          input.now,
        )
        .run();
    }
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action: 'contact.create',
          entityType: 'contact',
          entityId: contactId,
          after: {
            name: displayName,
            organizationUnitId: input.affiliation?.organizationUnitId ?? null,
          },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action: 'contact.create',
          entityType: 'contact',
          entityId: contactId,
          after: {
            name: displayName,
            organizationUnitId: input.affiliation?.organizationUnitId ?? null,
          },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    return this.get(contactId);
  }

  async patch(input: {
    actor: AccountRow;
    id: number;
    name?: string;
    title?: string | null;
    phone?: string | null;
    email?: string | null;
    wechat?: string | null;
    officeAddress?: string | null;
    profileSummary?: string | null;
    ownerAccountId?: number | null;
    remark?: string | null;
    confirmDuplicate?: boolean;
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new ContactRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个联系人。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const phone = input.phone === undefined ? current.phone : input.phone?.trim() || null;
    const email = input.email === undefined ? current.email : input.email?.trim() || null;
    const wechat = input.wechat === undefined ? current.wechat : input.wechat?.trim() || null;
    const phoneNormalized = phone ? normalizePhone(phone) || null : null;
    const emailNormalized = email ? normalizeEmail(email) || null : null;
    await this.assertDuplicates(
      phoneNormalized,
      emailNormalized,
      wechat,
      input.confirmDuplicate,
      current.id,
    );
    const result = await this.db
      .prepare(
        `UPDATE contact SET
           name = ?, title = ?, phone = ?, phone_normalized = ?, email = ?, email_normalized = ?,
           wechat = ?, office_address = ?, profile_summary = ?, owner_account_id = ?, remark = ?,
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        input.name?.trim() ?? current.name,
        input.title === undefined ? current.title : input.title?.trim() || null,
        phone,
        phoneNormalized,
        email,
        emailNormalized,
        wechat,
        input.officeAddress === undefined
          ? current.office_address
          : input.officeAddress?.trim() || null,
        input.profileSummary === undefined
          ? current.profile_summary
          : input.profileSummary?.trim() || null,
        input.ownerAccountId === undefined ? current.owner_account_id : input.ownerAccountId,
        input.remark === undefined ? current.remark : input.remark?.trim() || null,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action: 'contact.update',
          entityType: 'contact',
          entityId: current.id,
          before: { name: current.name },
          after: { name: input.name?.trim() ?? current.name },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action: 'contact.update',
          entityType: 'contact',
          entityId: current.id,
          before: { name: current.name },
          after: { name: input.name?.trim() ?? current.name },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    return this.get(input.id);
  }

  async setArchived(input: {
    actor: AccountRow;
    id: number;
    rowVersion: number;
    restore: boolean;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const current = await new ContactRepository(this.db).findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个联系人。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const result = await this.db
      .prepare(
        `UPDATE contact SET archived_at = ?, archived_by_account_id = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        input.restore ? null : input.now,
        input.restore ? null : input.actor.id,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action: input.restore ? 'contact.restore' : 'contact.archive',
          entityType: 'contact',
          entityId: current.id,
          after: { archivedAt: input.restore ? null : input.now },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action: input.restore ? 'contact.restore' : 'contact.archive',
          entityType: 'contact',
          entityId: current.id,
          after: { archivedAt: input.restore ? null : input.now },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    return this.get(input.id);
  }

  async addAffiliation(input: {
    actor: AccountRow;
    contactId: number;
    organizationUnitId: number;
    position?: string | null;
    isPrimary?: boolean;
    startDate?: string | null;
    endDate?: string | null;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const contact = await new ContactRepository(this.db).findById(input.contactId);
    if (!contact) {
      throw new AppError('NOT_FOUND', '找不到这个联系人。请返回列表刷新后再打开。');
    }
    const org = await new OrganizationRepository(this.db).findById(input.organizationUnitId);
    if (!org) {
      throw new AppError('NOT_FOUND', '所选任职机构不存在，请重新选择。');
    }
    assertDateOrder(input.startDate, input.endDate);
    const isPrimary = input.isPrimary !== false && !input.endDate ? 1 : input.isPrimary ? 1 : 0;
    const statements: D1PreparedStatement[] = [];
    if (isPrimary === 1 && !input.endDate) {
      statements.push(
        this.db
          .prepare(
            `UPDATE contact_affiliation SET is_primary = 0, updated_at = ?
             WHERE contact_id = ? AND end_date IS NULL AND is_primary = 1`,
          )
          .bind(input.now, input.contactId),
      );
    }
    statements.push(
      this.db
        .prepare(
          `INSERT INTO contact_affiliation (
            contact_id, organization_unit_id, position, is_primary, start_date, end_date, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.contactId,
          input.organizationUnitId,
          input.position?.trim() || null,
          isPrimary,
          input.startDate ?? null,
          input.endDate ?? null,
          input.now,
          input.now,
        ),
    );
    try {
      await this.db.batch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : '';
      if (message.includes('unique') || message.includes('constraint')) {
        throw new AppError('PRIMARY_AFFILIATION_CONFLICT', '主要任职冲突，或任职时间段重叠。请改成一段时间内只有一个主要任职');
      }
      throw error;
    }
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action: 'contact.affiliation_add',
          entityType: 'contact',
          entityId: input.contactId,
          after: { organizationUnitId: input.organizationUnitId, isPrimary: isPrimary === 1 },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action: 'contact.affiliation_add',
          entityType: 'contact',
          entityId: input.contactId,
          after: { organizationUnitId: input.organizationUnitId, isPrimary: isPrimary === 1 },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    return this.get(input.contactId);
  }

  async patchAffiliation(input: {
    actor: AccountRow;
    contactId: number;
    affiliationId: number;
    position?: string | null;
    isPrimary?: boolean;
    startDate?: string | null;
    endDate?: string | null;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const current = await new ContactRepository(this.db).findAffiliation(
      input.contactId,
      input.affiliationId,
    );
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这条任职记录。请刷新联系人后再试。');
    }
    const startDate = input.startDate === undefined ? current.start_date : input.startDate;
    const endDate = input.endDate === undefined ? current.end_date : input.endDate;
    assertDateOrder(startDate, endDate);
    const isPrimary = input.isPrimary === undefined ? current.is_primary : input.isPrimary ? 1 : 0;
    const statements: D1PreparedStatement[] = [];
    if (isPrimary === 1 && !endDate) {
      statements.push(
        this.db
          .prepare(
            `UPDATE contact_affiliation SET is_primary = 0, updated_at = ?
             WHERE contact_id = ? AND end_date IS NULL AND is_primary = 1 AND id != ?`,
          )
          .bind(input.now, input.contactId, input.affiliationId),
      );
    }
    statements.push(
      this.db
        .prepare(
          `UPDATE contact_affiliation SET position = ?, is_primary = ?, start_date = ?, end_date = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          input.position === undefined ? current.position : input.position?.trim() || null,
          isPrimary,
          startDate,
          endDate,
          input.now,
          input.affiliationId,
        ),
    );
    try {
      await this.db.batch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : '';
      if (
        message.includes('unique') ||
        message.includes('constraint') ||
        message.includes('check')
      ) {
        throw new AppError('VALIDATION_ERROR', '任职日期冲突，或主要任职设置不被允许。请检查开始/结束日期和主要任职后再保存');
      }
      throw error;
    }
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action: 'contact.affiliation_update',
          entityType: 'contact',
          entityId: input.contactId,
          after: { affiliationId: input.affiliationId, isPrimary: isPrimary === 1 },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action: 'contact.affiliation_update',
          entityType: 'contact',
          entityId: input.contactId,
          after: { affiliationId: input.affiliationId, isPrimary: isPrimary === 1 },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    return this.get(input.contactId);
  }

  async endAffiliation(input: {
    actor: AccountRow;
    contactId: number;
    affiliationId: number;
    endDate: string;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    return this.patchAffiliation({
      ...input,
      endDate: input.endDate,
      isPrimary: false,
    });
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
    const current = await new ContactRepository(this.db).findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个联系人。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const uniqueIds = [...new Set(input.topicIds)];
    const statements: D1PreparedStatement[] = [
      this.db.prepare('DELETE FROM contact_topic WHERE contact_id = ?').bind(input.id),
    ];
    for (const topicId of uniqueIds) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO contact_topic (contact_id, research_topic_id, created_at, created_by_account_id)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(input.id, topicId, input.now, input.actor.id),
      );
    }
    let versionUpdateIndex = statements.length;
    statements.push(
      this.db
        .prepare(
          `UPDATE contact SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?`,
        )
        .bind(input.now, input.id, input.rowVersion),
    );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'contact.topics',
      entityType: 'contact',
      entityId: input.id,
      after: { topicIds: uniqueIds },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'contact', id: input.id, expectedRowVersion: input.rowVersion }],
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
      if (!message.includes('NOT NULL constraint failed')) {
        throw error;
      }
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if ((results[versionUpdateIndex]?.meta.changes ?? 0) === 0) {
      throw new AppError('INTERNAL_ERROR', '研究方向没有保存成功，请刷新后再试');
    }
    return this.get(input.id);
  }

  async duplicateCandidates(query: { phone?: string; email?: string; wechat?: string }) {
    const rows = await new ContactRepository(this.db).duplicateCandidates({
      phoneNormalized: query.phone ? normalizePhone(query.phone) : null,
      emailNormalized: query.email ? normalizeEmail(query.email) : null,
      wechat: query.wechat?.trim() || null,
    });
    return rows.map((row) => this.toPublic(row));
  }

  async mergePreview(sourceId: number, targetId: number) {
    const repo = new ContactRepository(this.db);
    const source = await repo.findById(sourceId);
    const target = await repo.findById(targetId);
    if (!source || !target) {
      throw new AppError('NOT_FOUND', '找不到这个联系人。请返回列表刷新后再打开。');
    }
    if (sourceId === targetId) {
      throw new AppError('VALIDATION_ERROR', '不能和自己合并，请选择另一个联系人');
    }
    const [affiliationCount, topicCount] = await Promise.all([
      this.db
        .prepare('SELECT COUNT(*) AS count FROM contact_affiliation WHERE contact_id = ?')
        .bind(sourceId)
        .first<{ count: number }>(),
      this.db
        .prepare('SELECT COUNT(*) AS count FROM contact_topic WHERE contact_id = ?')
        .bind(sourceId)
        .first<{ count: number }>(),
    ]);
    const summary = {
      sourceId,
      targetId,
      sourceRowVersion: source.row_version,
      targetRowVersion: target.row_version,
      affiliationCount: affiliationCount?.count ?? 0,
      topicCount: topicCount?.count ?? 0,
    };
    return {
      ...summary,
      previewHash: await sha256Hex(JSON.stringify(summary)),
      sourceName: source.name,
      targetName: target.name,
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
    const preview = await this.mergePreview(input.sourceId, input.targetId);
    if (
      preview.previewHash !== input.previewHash ||
      preview.sourceRowVersion !== input.rowVersion ||
      preview.targetRowVersion !== input.targetRowVersion
    ) {
      throw new AppError('STALE_WRITE', '合并预览已过期，请重新预览后再合并');
    }
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `UPDATE contact_affiliation SET is_primary = 0
           WHERE contact_id = ? AND is_primary = 1 AND end_date IS NULL`,
        )
        .bind(input.sourceId),
      this.db
        .prepare(
          `DELETE FROM contact_affiliation WHERE id IN (
             SELECT s.id FROM contact_affiliation s
             JOIN contact_affiliation t
               ON t.contact_id = ?
              AND t.organization_unit_id = s.organization_unit_id
              AND IFNULL(t.start_date, '') = IFNULL(s.start_date, '')
             WHERE s.contact_id = ?
           )`,
        )
        .bind(input.targetId, input.sourceId),
      this.db
        .prepare('UPDATE contact_affiliation SET contact_id = ? WHERE contact_id = ?')
        .bind(input.targetId, input.sourceId),
      this.db
        .prepare(
          `DELETE FROM contact_topic WHERE contact_id = ? AND research_topic_id IN (
             SELECT research_topic_id FROM (SELECT research_topic_id FROM contact_topic WHERE contact_id = ?)
           )`,
        )
        .bind(input.sourceId, input.targetId),
      this.db
        .prepare('UPDATE contact_topic SET contact_id = ? WHERE contact_id = ?')
        .bind(input.targetId, input.sourceId),
    ];
    let sourceArchiveIndex = statements.length;
    statements.push(
      this.db
        .prepare(
          `UPDATE contact SET archived_at = ?, archived_by_account_id = ?, updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ?`,
        )
        .bind(input.now, input.actor.id, input.now, input.sourceId, input.rowVersion),
    );
    let targetBumpIndex = statements.length;
    statements.push(
      this.db
        .prepare(
          `UPDATE contact SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?`,
        )
        .bind(input.now, input.targetId, input.targetRowVersion),
    );
    statements.push(
      this.db
        .prepare(
          `INSERT INTO entity_merge_map (entity_type, source_id, target_id, reason, merged_by_account_id, merged_at)
           VALUES ('contact', ?, ?, ?, ?, ?)`,
        )
        .bind(input.sourceId, input.targetId, input.reason, input.actor.id, input.now),
    );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'contact.merge',
      entityType: 'contact',
      entityId: input.targetId,
      before: { sourceId: input.sourceId },
      after: preview,
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [
        { table: 'contact', id: input.sourceId, expectedRowVersion: input.rowVersion },
        { table: 'contact', id: input.targetId, expectedRowVersion: input.targetRowVersion },
      ],
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    sourceArchiveIndex += 1;
    targetBumpIndex += 1;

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
    if (
      (results[sourceArchiveIndex]?.meta.changes ?? 0) === 0 ||
      (results[targetBumpIndex]?.meta.changes ?? 0) === 0
    ) {
      throw new AppError('INTERNAL_ERROR', '合并没有完成，请刷新后再试');
    }
    return this.get(input.targetId);
  }
}
