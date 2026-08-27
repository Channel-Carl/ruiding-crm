import { CONTRACT_STATUS_LABELS, OPPORTUNITY_STATUS_LABELS, TRACKING_STATUS_PRESETS, labelOf, type ContractStatus } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import { auditStatement, guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  ContractRepository,
  type ContractItemRow,
  type ContractPartyRow,
  type ContractRow,
  type ContractShipmentRow,
  contractSortColumn,
} from '../../db/repositories/contract.repository';
import { allocateContractNo } from '../../db/transaction/business-number';
import { sumLineAmounts } from '../../lib/opportunity-math';
import { computeDeltaPct } from '../../lib/dashboard-math';
import { escapeLike } from '../../lib/query';
import { AssetService } from '../asset/asset.service';
import { AssetRepository } from '../../db/repositories/asset.repository';

export interface ServiceBase {
  actor: AccountRow;
  now: string;
  requestId: string;
  ipHash: string | null;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function monthWindow(nowIso: string) {
  const today = new Date(Date.parse(nowIso) + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const parts = today.split('-').map(Number);
  const year = parts[0] ?? 1970;
  const month = parts[1] ?? 1;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  return {
    today,
    monthStart: `${year}-${pad2(month)}-01`,
    monthEnd: `${year}-${pad2(month)}-${pad2(new Date(Date.UTC(year, month, 0)).getUTCDate())}`,
    prevStart: `${prevYear}-${pad2(prevMonth)}-01`,
    prevEnd: `${prevYear}-${pad2(prevMonth)}-${pad2(new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate())}`,
  };
}

export function toPublicContract(row: ContractRow) {
  return {
    id: row.id,
    contractNo: row.contract_no,
    title: row.title,
    status: row.status as ContractStatus,
    signDate: row.sign_date,
    effectiveDate: row.effective_date,
    amountCents: row.amount_cents,
    ownerAccountId: row.owner_account_id,
    paymentTerms: row.payment_terms,
    deliveryRequirement: row.delivery_requirement,
    acceptanceRequirement: row.acceptance_requirement,
    completionNote: row.completion_note,
    cancelledReason: row.cancelled_reason,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

export function toPublicItem(row: ContractItemRow) {
  return {
    id: row.id,
    seqNo: row.seq_no,
    productId: row.product_id,
    brandSnapshot: row.brand_snapshot,
    modelSnapshot: row.model_snapshot,
    description: row.description,
    quantity: row.quantity,
    unitPriceCents: row.unit_price_cents,
    amountCents: row.amount_cents,
    warrantyMonths: row.warranty_months,
    warrantyStartRule: row.warranty_start_rule,
    specifiedWarrantyStartDate: row.specified_warranty_start_date,
  };
}

export function toPublicParty(row: ContractPartyRow) {
  return {
    organizationUnitId: row.organization_unit_id,
    role: row.role,
    nameSnapshot: row.name_snapshot,
    addressSnapshot: row.address_snapshot,
    contactSnapshot: row.contact_snapshot,
  };
}

export function toPublicShipment(row: ContractShipmentRow) {
  return {
    id: row.id,
    contractId: row.contract_id,
    trackingNo: row.tracking_no,
    shippedAt: row.shipped_at,
    recipientAddress: row.recipient_address,
    recipientContact: row.recipient_contact,
    remark: row.remark,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const REQUIRED_ROLES = ['seller', 'buyer', 'end_user'];

export class ContractService {
  constructor(private readonly db: D1Database) {}

  private repo(): ContractRepository {
    return new ContractRepository(this.db);
  }

  async get(id: number) {
    const repo = this.repo();
    const row = await repo.findById(id);
    if (!row) throw new AppError('NOT_FOUND', '合同不存在');
    const [opportunityIds, parties, items, installments, receivedTotal, shipments] = await Promise.all([
      repo.opportunityIds(id),
      repo.parties(id),
      repo.items(id),
      repo.installments(id),
      repo.effectiveReceivedCents(id),
      repo.shipments(id),
    ]);
    const itemTotal = sumLineAmounts(
      items.map((item) => ({ quantity: item.quantity, unitPriceCents: item.unit_price_cents })),
    );
    const plannedTotal = installments
      .filter((installment) => installment.cancelled_at === null)
      .reduce((sum, installment) => sum + installment.amount_cents, 0);
    const missingRoles = REQUIRED_ROLES.filter(
      (role) => !parties.some((party) => party.role === role),
    );
    const warnings: string[] = [];
    if (row.status === 'draft') {
      if (missingRoles.length > 0) warnings.push(`缺少必需合同方角色：${missingRoles.join('/')}`);
      if (items.length === 0) warnings.push('尚无产品明细');
      else if (itemTotal !== row.amount_cents) warnings.push('明细总额与合同金额不一致');
      if (installments.length === 0) warnings.push('尚无回款计划');
      else if (plannedTotal !== row.amount_cents) warnings.push('回款计划总额与合同金额不一致');
    }
    if (receivedTotal > plannedTotal && row.status !== 'draft') {
      warnings.push('有效实收超过未取消计划总额，请核查');
    }
    return {
      ...toPublicContract(row),
      opportunityIds,
      parties: parties.map(toPublicParty),
      items: items.map(toPublicItem),
      installmentCount: installments.length,
      derived: {
        itemTotalCents: itemTotal,
        plannedTotalCents: plannedTotal,
        receivedTotalCents: receivedTotal,
        outstandingCents: Math.max(0, row.amount_cents - receivedTotal),
        amountDifferenceCents:
          items.length === 0 ? null : itemTotal - row.amount_cents,
        planDifferenceCents:
          installments.length === 0 ? null : plannedTotal - row.amount_cents,
        missingRoles,
        hasOverdueInstallment: false, // refined in 3C ledger
      },
      warnings,
      shipments: shipments.map(toPublicShipment),
    };
  }

  async listReceivables(input: {
    q?: string;
    outstandingOnly?: boolean;
    page: number;
    pageSize: number;
  }) {
    const { rows, total } = await this.repo().listReceivables(input);
    return {
      items: rows.map((row) => ({
        ...toPublicContract(row),
        receivedTotalCents: row.received_cents,
        outstandingCents: Math.max(0, row.amount_cents - row.received_cents),
      })),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  async list(input: {
    q?: string;
    organizationUnitId?: number;
    opportunityId?: number;
    endUserOrganizationId?: number;
    ownerAccountId?: number;
    status?: ContractStatus;
    signDateFrom?: string;
    signDateTo?: string;
    archived?: boolean;
    sort?: string;
    page: number;
    pageSize: number;
  }) {
    const { rows, total } = await this.repo().list({
      ...input,
      q: input.q ? escapeLike(input.q.trim()) : undefined,
      sortColumn: contractSortColumn(input.sort),
    });
    return {
      items: rows.map(toPublicContract),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  async stats(nowIso: string) {
    const window = monthWindow(nowIso);
    const [summary, warrantyExpiringCount] = await Promise.all([
      this.repo().statsSummary({
        prevEnd: window.prevEnd,
        monthStart: window.monthStart,
        monthEnd: window.monthEnd,
        prevStart: window.prevStart,
      }),
      this.repo().warrantyExpiringCount(window.today),
    ]);
    const card = (value: number, previousValue: number) => ({
      value,
      previousValue,
      deltaPct: computeDeltaPct(value, previousValue),
    });
    return {
      asOf: window.today,
      total: card(summary.totalNow, summary.totalPrev),
      performing: card(summary.performingNow, summary.performingPrev),
      monthSignedCents: card(summary.monthSignedCents, summary.monthSignedCentsPrev),
      warrantyExpiringCount,
    };
  }

  async create(input: ServiceBase & {
    title?: string;
    amountCents?: number;
    ownerAccountId?: number;
    paymentTerms?: string | null;
    deliveryRequirement?: string | null;
    acceptanceRequirement?: string | null;
    opportunityIds?: number[];
  }) {
    // Validate linked opportunities exist and are not closed.
    const uniqueOppIds = [...new Set(input.opportunityIds ?? [])];
    for (const oppId of uniqueOppIds) {
      const opp = await this.db
        .prepare("SELECT status FROM opportunity WHERE id = ? AND archived_at IS NULL")
        .bind(oppId)
        .first<{ status: string }>();
      if (!opp) {
        throw new AppError('CONTRACT_LINKED_OPPORTUNITY_INVALID', `商机 ${oppId} 不存在`);
      }
      if (opp.status === 'won' || opp.status === 'lost') {
        throw new AppError(
          'CONTRACT_LINKED_OPPORTUNITY_INVALID',
          `商机 ${oppId} 处于「${labelOf(OPPORTUNITY_STATUS_LABELS, opp.status)}」状态，不能关联合同`,
        );
      }
    }

    const contractNo = await allocateContractNo(this.db, input.now);
    const insert = await this.db
      .prepare(
        `INSERT INTO contract (
           contract_no, title, amount_cents, owner_account_id, payment_terms,
           delivery_requirement, acceptance_requirement, created_by_account_id,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        contractNo,
        defaultText(input.title, '未命名合同'),
        input.amountCents ?? 0,
        input.ownerAccountId ?? input.actor.id,
        input.paymentTerms?.trim() || null,
        input.deliveryRequirement?.trim() || null,
        input.acceptanceRequirement?.trim() || null,
        input.actor.id,
        input.now,
        input.now,
      )
      .run();
    const id = Number(insert.meta.last_row_id);

    if (uniqueOppIds.length > 0) {
      await this.replaceOpportunityLinks(id, uniqueOppIds, input.actor.id, input.now);
    }
    const statement = auditStatement({
      accountId: input.actor.id,
      action: 'contract.create',
      entityType: 'contract',
      entityId: id,
      after: { contractNo, title: input.title?.trim() || '未命名合同', amountCents: input.amountCents ?? 0 },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db.prepare(statement.sql).bind(...statement.params).run();
    return this.get(id);
  }

  private async runGuardedBatch(statements: D1PreparedStatement[]): Promise<void> {
    try {
      await this.db.batch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('FOREIGN KEY constraint failed') || message.includes('NOT NULL constraint failed')) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw error;
    }
  }

  private guardedContractAudit(
    input: ServiceBase & {
      action: string;
      entityId: number;
      rowVersion: number;
      after?: unknown;
      before?: unknown;
    },
  ) {
    return guardedAuditStatement({
      accountId: input.actor.id,
      action: input.action,
      entityType: 'contract',
      entityId: input.entityId,
      before: input.before,
      after: input.after,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'contract', id: input.entityId, expectedRowVersion: input.rowVersion }],
    });
  }

  private opportunityLinkStatements(
    contractId: number,
    opportunityIds: number[],
    actorId: number,
    now: string,
  ): D1PreparedStatement[] {
    const statements: D1PreparedStatement[] = [
      this.db.prepare('DELETE FROM contract_opportunity WHERE contract_id = ?').bind(contractId),
    ];
    for (const oppId of [...new Set(opportunityIds)]) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO contract_opportunity (contract_id, opportunity_id, created_at, created_by_account_id)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(contractId, oppId, now, actorId),
      );
    }
    return statements;
  }

  private async replaceOpportunityLinks(
    contractId: number,
    opportunityIds: number[],
    actorId: number,
    now: string,
  ): Promise<void> {
    await this.db.batch(this.opportunityLinkStatements(contractId, opportunityIds, actorId, now));
  }

  async patch(input: ServiceBase & {
    id: number;
    title?: string;
    ownerAccountId?: number;
    paymentTerms?: string | null;
    deliveryRequirement?: string | null;
    acceptanceRequirement?: string | null;
    completionNote?: string | null;
    amountCents?: number;
    rowVersion: number;
  }) {
    const repo = this.repo();
    const current = await repo.findById(input.id);
    if (!current || current.archived_at) throw new AppError('NOT_FOUND', '合同不存在');
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const terminal = current.status === 'completed' || current.status === 'cancelled';
    if (terminal) {
      throw new AppError('CONTRACT_TERMINAL_EDIT_FORBIDDEN', `「${labelOf(CONTRACT_STATUS_LABELS, current.status)}」合同不能编辑`);
    }
    const signedLocked = current.status !== 'draft';
    const financialTouched =
      input.amountCents !== undefined && input.amountCents !== current.amount_cents;
    if (signedLocked && financialTouched) {
      throw new AppError(
        'CONTRACT_STATUS_TRANSITION_INVALID',
        '签署后不能修改合同金额。如需调整，请作废后重建。',
      );
    }

    const updateResult = await this.db
      .prepare(
        `UPDATE contract SET title = ?, owner_account_id = ?, payment_terms = ?,
           delivery_requirement = ?, acceptance_requirement = ?, completion_note = ?,
           amount_cents = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
      )
      .bind(
        input.title === undefined ? current.title : input.title.trim(),
        input.ownerAccountId ?? current.owner_account_id,
        input.paymentTerms === undefined ? current.payment_terms : input.paymentTerms?.trim() || null,
        input.deliveryRequirement === undefined
          ? current.delivery_requirement
          : input.deliveryRequirement?.trim() || null,
        input.acceptanceRequirement === undefined
          ? current.acceptance_requirement
          : input.acceptanceRequirement?.trim() || null,
        input.completionNote === undefined
          ? current.completion_note
          : input.completionNote?.trim() || null,
        input.amountCents ?? current.amount_cents,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();
    if ((updateResult.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const statement = auditStatement({
      accountId: input.actor.id,
      action: 'contract.update',
      entityType: 'contract',
      entityId: current.id,
      before: { title: current.title, amountCents: current.amount_cents },
      after: {
        title: input.title === undefined ? current.title : input.title.trim(),
        amountCents: input.amountCents ?? current.amount_cents,
      },
      reason: null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db.prepare(statement.sql).bind(...statement.params).run();
    return this.get(input.id);
  }

  private async loadMutable(id: number, rowVersion: number): Promise<ContractRow> {
    const current = await this.repo().findById(id);
    if (!current || current.archived_at) throw new AppError('NOT_FOUND', '合同不存在');
    if (current.row_version !== rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    return current;
  }

  /** Draft-only replacement of the linked opportunity set. */
  async replaceOpportunities(input: ServiceBase & {
    id: number;
    opportunityIds: number[];
    rowVersion: number;
  }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'draft') {
      throw new AppError('CONTRACT_STATUS_TRANSITION_INVALID', '仅草稿可替换关联商机');
    }
    const uniqueIds = [...new Set(input.opportunityIds)];
    for (const oppId of uniqueIds) {
      const opp = await this.db
        .prepare('SELECT status FROM opportunity WHERE id = ? AND archived_at IS NULL')
        .bind(oppId)
        .first<{ status: string }>();
      if (!opp || opp.status === 'won' || opp.status === 'lost') {
        throw new AppError('CONTRACT_LINKED_OPPORTUNITY_INVALID', `商机 ${oppId} 不可关联合同`);
      }
    }
    const audit = this.guardedContractAudit({
      ...input,
      action: 'contract.opportunities',
      entityId: current.id,
      after: { opportunityIds: uniqueIds },
    });
    const statements: D1PreparedStatement[] = [
      this.db.prepare(audit.sql).bind(...audit.params),
      ...this.opportunityLinkStatements(current.id, uniqueIds, input.actor.id, input.now),
      this.db
        .prepare('UPDATE contract SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?')
        .bind(input.now, current.id, input.rowVersion),
    ];
    await this.runGuardedBatch(statements);
    return this.get(input.id);
  }

  /** Draft-only replacement of parties; snapshots are user-confirmable. */
  async replaceParties(input: ServiceBase & {
    id: number;
    parties: Array<{
      organizationUnitId: number;
      role: string;
      nameSnapshot: string;
      addressSnapshot?: string | null;
      contactSnapshot?: string | null;
    }>;
    rowVersion: number;
  }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'draft') {
      throw new AppError('CONTRACT_STATUS_TRANSITION_INVALID', '仅草稿可替换合同方');
    }
    const seen = new Set<string>();
    for (const party of input.parties) {
      const key = `${party.organizationUnitId}:${party.role}`;
      if (seen.has(key)) {
        throw new AppError('VALIDATION_ERROR', `合同方重复：${key}`);
      }
      seen.add(key);
      const org = await this.db
        .prepare('SELECT id FROM organization_unit WHERE id = ?')
        .bind(party.organizationUnitId)
        .first<{ id: number }>();
      if (!org) throw new AppError('NOT_FOUND', `合同方机构 ${party.organizationUnitId} 不存在`);
    }
    const statements: D1PreparedStatement[] = [
      this.db.prepare('DELETE FROM contract_party WHERE contract_id = ?').bind(current.id),
    ];
    for (const party of input.parties) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO contract_party (contract_id, organization_unit_id, role, name_snapshot,
               address_snapshot, contact_snapshot, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            current.id,
            party.organizationUnitId,
            party.role,
            party.nameSnapshot.trim(),
            party.addressSnapshot ?? null,
            party.contactSnapshot ?? null,
            input.now,
            input.now,
          ),
      );
    }
    statements.push(
      this.db
        .prepare('UPDATE contract SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?')
        .bind(input.now, current.id, input.rowVersion),
    );
    const audit = this.guardedContractAudit({
      ...input,
      action: 'contract.parties',
      entityId: current.id,
      after: { count: input.parties.length },
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    await this.runGuardedBatch(statements);
    return this.get(input.id);
  }

  /** Draft-only replacement of line items with row-level math validation. */
  async replaceItems(input: ServiceBase & {
    id: number;
    items: Array<{
      seqNo: number;
      productId?: number | null;
      brandSnapshot?: string;
      modelSnapshot?: string;
      description?: string;
      quantity?: number;
      unitPriceCents?: number;
      warrantyMonths?: number;
      warrantyStartRule?: string;
      specifiedWarrantyStartDate?: string | null;
    }>;
    rowVersion: number;
  }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'draft') {
      throw new AppError('CONTRACT_STATUS_TRANSITION_INVALID', '仅草稿可替换产品明细');
    }
    const seenSeq = new Set<number>();
    for (const item of input.items) {
      if (seenSeq.has(item.seqNo)) {
        throw new AppError('VALIDATION_ERROR', `明细序号重复：${item.seqNo}`, { items: String(item.seqNo) });
      }
      seenSeq.add(item.seqNo);
      const line = (item.quantity ?? 1) * (item.unitPriceCents ?? 0);
      if (!Number.isSafeInteger(line)) {
        throw new AppError('CONTRACT_ITEM_AMOUNT_MISMATCH', `序号 ${item.seqNo} 行金额溢出安全整数范围`);
      }
      if (item.warrantyStartRule === 'specified' && !item.specifiedWarrantyStartDate) {
        throw new AppError('VALIDATION_ERROR', `序号 ${item.seqNo} 指定起算日缺失`, { items: String(item.seqNo) });
      }
      if (item.productId) {
        const product = await this.db
          .prepare('SELECT is_active FROM product WHERE id = ?')
          .bind(item.productId)
          .first<{ is_active: number }>();
        if (!product || product.is_active !== 1) {
          throw new AppError('VALIDATION_ERROR', `产品 ${item.productId} 不存在或已停用`, { items: String(item.productId) });
        }
      }
    }
    const statements: D1PreparedStatement[] = [
      this.db.prepare('DELETE FROM contract_item WHERE contract_id = ?').bind(current.id),
    ];
    for (const item of input.items) {
      const brandSnapshot = defaultText(item.brandSnapshot, '—');
      const modelSnapshot = defaultText(item.modelSnapshot, '—');
      const description = defaultText(item.description, '—');
      const quantity = item.quantity ?? 1;
      const unitPriceCents = item.unitPriceCents ?? 0;
      statements.push(
        this.db
          .prepare(
            `INSERT INTO contract_item (contract_id, seq_no, product_id, brand_snapshot, model_snapshot,
               description, quantity, unit_price_cents, amount_cents, warranty_months,
               warranty_start_rule, specified_warranty_start_date, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            current.id,
            item.seqNo,
            item.productId ?? null,
            brandSnapshot,
            modelSnapshot,
            description,
            quantity,
            unitPriceCents,
            quantity * unitPriceCents,
            item.warrantyMonths ?? 0,
            item.warrantyStartRule ?? 'installation',
            item.warrantyStartRule === 'specified' ? item.specifiedWarrantyStartDate! : null,
            input.now,
            input.now,
          ),
      );
    }
    statements.push(
      this.db
        .prepare('UPDATE contract SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?')
        .bind(input.now, current.id, input.rowVersion),
    );
    const audit = this.guardedContractAudit({
      ...input,
      action: 'contract.items',
      entityId: current.id,
      after: { count: input.items.length },
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    await this.runGuardedBatch(statements);
    return this.get(input.id);
  }

  /** Replace shipment records; allowed until contract is completed/cancelled. */
  async replaceShipments(input: ServiceBase & {
    id: number;
    items: Array<{
      trackingNo?: string | null;
      shippedAt?: string | null;
      recipientAddress?: string | null;
      recipientContact?: string | null;
      remark?: string | null;
    }>;
    rowVersion: number;
  }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (['completed', 'cancelled'].includes(current.status)) {
      throw new AppError('CONTRACT_TERMINAL_EDIT_FORBIDDEN', '已完成或已作废合同不能修改发货信息');
    }
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `UPDATE contract_shipment SET archived_at = ?, archived_by_account_id = ?, updated_at = ?
           WHERE contract_id = ? AND archived_at IS NULL`,
        )
        .bind(input.now, input.actor.id, input.now, current.id),
    ];
    for (const item of input.items) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO contract_shipment (
               contract_id, tracking_no, shipped_at, recipient_address, recipient_contact, remark,
               created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            current.id,
            item.trackingNo?.trim() || null,
            item.shippedAt ?? null,
            item.recipientAddress?.trim() || null,
            item.recipientContact?.trim() || null,
            item.remark?.trim() || null,
            input.now,
            input.now,
          ),
      );
    }
    statements.push(
      this.db
        .prepare('UPDATE contract SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?')
        .bind(input.now, current.id, input.rowVersion),
    );
    const audit = this.guardedContractAudit({
      ...input,
      action: 'contract.shipments',
      entityId: current.id,
      after: { count: input.items.length },
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    await this.runGuardedBatch(statements);
    return this.get(input.id);
  }

  /**
   * Signing: draft → signed. Product lines require an end_user so asset placeholders can be created.
   */
  async sign(input: ServiceBase & {
    id: number;
    signDate: string;
    effectiveDate?: string | null;
    markLinkedOpportunitiesWon?: boolean;
    rowVersion: number;
  }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'draft') {
      throw new AppError('CONTRACT_STATUS_TRANSITION_INVALID', `只有草稿可以签署（当前为「${labelOf(CONTRACT_STATUS_LABELS, current.status)}」）`);
    }

    const items = await this.repo().items(current.id);
    if (items.length > 0) {
      const endUser = await this.db
        .prepare(`SELECT organization_unit_id FROM contract_party WHERE contract_id = ? AND role = 'end_user' LIMIT 1`)
        .bind(current.id)
        .first<{ organization_unit_id: number }>();
      if (!endUser) {
        throw new AppError(
          'CONTRACT_SIGN_INCOMPLETE',
          '合同已有产品明细，签署前需要指定最终用户，否则无法生成设备台账',
        );
      }
    }

    const markWon = input.markLinkedOpportunitiesWon !== false;
    const winnables = await this.repo().winnableOpportunities(current.id);

    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `UPDATE contract SET status = 'signed', sign_date = ?, effective_date = COALESCE(?, effective_date),
             updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND status = 'draft' AND archived_at IS NULL`,
        )
        .bind(input.signDate, input.effectiveDate ?? null, input.now, current.id, input.rowVersion),
    ];
    if (markWon) {
      for (const opportunity of winnables) {
        statements.push(
          this.db
            .prepare(
              `UPDATE opportunity SET status = 'won', won_date = ?, lost_date = NULL, lost_reason = NULL,
                 hold_reason = NULL, resume_date = NULL, current_blocker = ?, last_meaningful_activity_at = ?,
                 updated_at = ?, row_version = row_version + 1
               WHERE id = ? AND status IN ('open','on_hold')`,
            )
            .bind(input.signDate, TRACKING_STATUS_PRESETS[3], input.now, input.now, opportunity.id),
        );
      }
    }
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: markWon ? 'contract.sign_with_win' : 'contract.sign',
      entityType: 'contract',
      entityId: current.id,
      before: { status: 'draft' },
      after: { status: 'signed', signDate: input.signDate, wonOpportunities: winnables.map((o) => o.id) },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'contract', id: current.id, expectedRowVersion: input.rowVersion }],
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    try {
      await this.db.batch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('NOT NULL constraint failed')) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw error;
    }
    const assetWarnings = await this.autoGenerateAssetsFromContract(input, current.id);
    const signed = await this.get(input.id);
    return assetWarnings.length ? { ...signed, warnings: [...signed.warnings, ...assetWarnings] } : signed;
  }

  /** After sign, create placeholder assets per contract line (serial no. filled later). */
  private async autoGenerateAssetsFromContract(input: ServiceBase, contractId: number): Promise<string[]> {
    const warnings: string[] = [];
    const endUser = await this.db
      .prepare(`SELECT organization_unit_id FROM contract_party WHERE contract_id = ? AND role = 'end_user' LIMIT 1`)
      .bind(contractId)
      .first<{ organization_unit_id: number }>();
    if (!endUser) {
      const items = await this.repo().items(contractId);
      if (items.length > 0) {
        warnings.push('未指定最终用户，已跳过设备台账占位');
      }
      return warnings;
    }

    const items = await this.repo().items(contractId);
    const assetService = new AssetService(this.db);
    const assetRepo = new AssetRepository(this.db);

    for (const item of items) {
      const existing = await assetRepo.generatedQuantityForItem(item.id);
      const remaining = item.quantity - existing;
      if (remaining <= 0) continue;
      try {
        await assetService.generateFromContractItem({
          ...input,
          contractItemId: item.id,
          quantity: remaining,
          mode: 'per_unit',
          confirmEndUserOrganizationId: endUser.organization_unit_id,
        });
      } catch (error) {
        const message = error instanceof AppError ? error.message : '设备占位生成失败';
        warnings.push(`明细「${item.model_snapshot}」未能生成设备：${message}`);
      }
    }
    return warnings;
  }

  async startPerformance(input: ServiceBase & { id: number; rowVersion: number }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'signed') {
      throw new AppError('CONTRACT_STATUS_TRANSITION_INVALID', '只有已签署的合同可以开始履约');
    }
    const result = await this.db
      .prepare(
        `UPDATE contract SET status = 'performing', updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND status = 'signed'`,
      )
      .bind(input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const statement = auditStatement({
      accountId: input.actor.id,
      action: 'contract.start_performance',
      entityType: 'contract',
      entityId: current.id,
      before: { status: 'signed' },
      after: { status: 'performing' },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db.prepare(statement.sql).bind(...statement.params).run();
    return this.get(input.id);
  }

  async complete(input: ServiceBase & {
    id: number;
    rowVersion: number;
    completionNote?: string;
    overrideUnmetConditions?: boolean;
  }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'performing') {
      throw new AppError('CONTRACT_STATUS_TRANSITION_INVALID', '只有履约中的合同可以完成');
    }
    const isAdmin = input.actor.is_admin === 1;
    const receivedTotal = await this.repo().effectiveReceivedCents(current.id);
    const settled = receivedTotal >= current.amount_cents;
    const assetsAccepted = await this.repo().assetsAcceptedForCompletion(current.id);
    const note = input.completionNote?.trim() || null;
    const unmet = !settled || !assetsAccepted;
    if (unmet) {
      const canOverride = isAdmin && Boolean(input.overrideUnmetConditions) && Boolean(note);
      if (!canOverride) {
        if (!assetsAccepted) {
          throw new AppError(
            'CONTRACT_ACCEPTANCE_INCOMPLETE',
            '尚有设备未验收。管理员可填写原因后提前完成。',
          );
        }
        throw new AppError('CONTRACT_HAS_EFFECTIVE_RECEIPTS', '回款尚未达到合同金额，完成需管理员执行并填写原因');
      }
    }
    const result = await this.db
      .prepare(
        `UPDATE contract SET status = 'completed', completion_note = COALESCE(?, completion_note),
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND status = 'performing'`,
      )
      .bind(note, input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const statement = auditStatement({
      accountId: input.actor.id,
      action: unmet ? 'contract.complete_override' : 'contract.complete',
      entityType: 'contract',
      entityId: current.id,
      before: { status: 'performing', receivedTotal, assetsAccepted },
      after: { status: 'completed', note },
      reason: note,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db.prepare(statement.sql).bind(...statement.params).run();
    return this.get(input.id);
  }

  async cancel(input: ServiceBase & {
    id: number;
    rowVersion: number;
    reason: string;
    forceWithOutstandingFinancialRecords?: boolean;
  }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status === 'completed' || current.status === 'cancelled') {
      throw new AppError('CONTRACT_TERMINAL_EDIT_FORBIDDEN', `「${labelOf(CONTRACT_STATUS_LABELS, current.status)}」合同不能取消`);
    }
    const hasReceipts = await this.repo().hasEffectiveReceipts(current.id);
    if (hasReceipts && !(input.actor.is_admin === 1 && input.forceWithOutstandingFinancialRecords)) {
      throw new AppError('CONTRACT_HAS_EFFECTIVE_RECEIPTS', '合同已有有效回款记录，取消需管理员显式确认', {
        forceWithOutstandingFinancialRecords: 'true',
      });
    }
    const result = await this.db
      .prepare(
        `UPDATE contract SET status = 'cancelled', cancelled_reason = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(input.reason.trim(), input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const statement = auditStatement({
      accountId: input.actor.id,
      action: 'contract.cancel',
      entityType: 'contract',
      entityId: current.id,
      before: { status: current.status },
      after: { status: 'cancelled' },
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db.prepare(statement.sql).bind(...statement.params).run();
    return this.get(input.id);
  }

  async archive(input: ServiceBase & { id: number; rowVersion: number; restore: boolean; reason: string }) {
    const current = await this.repo().findById(input.id);
    if (!current) throw new AppError('NOT_FOUND', '合同不存在');
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (!input.restore && (current.status === 'completed' || current.status === 'cancelled')) {
      throw new AppError('CONTRACT_TERMINAL_EDIT_FORBIDDEN', '终态合同不能归档');
    }
    const result = await this.db
      .prepare(
        `UPDATE contract SET archived_at = ?, archived_by_account_id = ?, updated_at = ?, row_version = row_version + 1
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
    const statement = auditStatement({
      accountId: input.actor.id,
      action: input.restore ? 'contract.restore' : 'contract.archive',
      entityType: 'contract',
      entityId: current.id,
      before: { archivedAt: current.archived_at },
      after: { archivedAt: input.restore ? null : input.now },
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db.prepare(statement.sql).bind(...statement.params).run();
    return this.get(input.id);
  }
}
