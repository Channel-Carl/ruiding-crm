import {
  CONTRACT_PARTY_ROLE_LABELS,
  CONTRACT_STATUS_LABELS,
  OPPORTUNITY_STATUS_LABELS,
  REQUIRED_SIGN_PARTY_ROLES,
  TRACKING_STATUS_PRESETS,
  formatYuan,
  labelOf,
  type ContractStatus,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import { shanghaiToday } from '../../lib/payment-status';
import { auditStatement, guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import { isGuardedAuditFailure, runGuardedBatch } from '../../db/transaction/guarded-batch';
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
import { computeWarrantyUntil } from '../../lib/warranty';
import { AssetService } from '../asset/asset.service';
import { AssetRepository } from '../../db/repositories/asset.repository';
import {
  EFFECTIVE_RECEIPT_WHERE_CLAUSE,
  contractReceivableTargetCents,
} from '../../lib/payment-sql';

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
  const today = shanghaiToday(nowIso);
  const parts = today.split('-').map(Number);
  const year = parts[0] ?? 1970;
  const month = parts[1] ?? 1;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  return {
    today,
    yearStart: `${year}-01-01`,
    yearEndExclusive: `${year + 1}-01-01`,
    monthStart: `${year}-${pad2(month)}-01`,
    monthEnd: `${year}-${pad2(month)}-${pad2(new Date(Date.UTC(year, month, 0)).getUTCDate())}`,
    prevStart: `${prevYear}-${pad2(prevMonth)}-01`,
    prevEnd: `${prevYear}-${pad2(prevMonth)}-${pad2(new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate())}`,
  };
}

function receivableMonthKeys(nowIso: string): {
  keys: string[];
  endExclusive: string;
  asOf: string;
} {
  const asOf = shanghaiToday(nowIso);
  const [year, month] = asOf.split('-').map(Number);
  const keys: string[] = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1 - offset, 1));
    keys.push(`${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}`);
  }
  const nextMonth = new Date(Date.UTC(year ?? 1970, month ?? 1, 1));
  return {
    keys,
    endExclusive: `${nextMonth.getUTCFullYear()}-${pad2(nextMonth.getUTCMonth() + 1)}-01`,
    asOf,
  };
}

function receivableCollectionPeriods(nowIso: string): Array<{
  key: 'year' | 'month' | 'week';
  start: string;
  endExclusive: string;
}> {
  const asOf = new Date(Date.parse(nowIso) + 8 * 60 * 60 * 1000);
  const dateKey = (date: Date) => date.toISOString().slice(0, 10);
  const day = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate()));
  const plusDays = (date: Date, days: number) => new Date(date.getTime() + days * 86_400_000);
  const weekStart = plusDays(day, -((day.getUTCDay() + 6) % 7));
  return [
    {
      key: 'year',
      start: `${day.getUTCFullYear()}-01-01`,
      endExclusive: `${day.getUTCFullYear() + 1}-01-01`,
    },
    {
      key: 'month',
      start: `${day.getUTCFullYear()}-${pad2(day.getUTCMonth() + 1)}-01`,
      endExclusive: dateKey(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1))),
    },
    { key: 'week', start: dateKey(weekStart), endExclusive: dateKey(plusDays(weekStart, 7)) },
  ];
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
    actualAmountCents: row.actual_amount_cents,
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
    deliveryNo: row.delivery_no,
    contractId: row.contract_id,
    status: row.status,
    carrierName: row.carrier_name,
    trackingNo: row.tracking_no,
    shippedAt: row.shipped_at,
    recipientAddress: row.recipient_address,
    recipientContact: row.recipient_contact,
    recipientPhone: row.recipient_phone,
    remark: row.remark,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ContractService {
  constructor(private readonly db: D1Database) {}

  private repo(): ContractRepository {
    return new ContractRepository(this.db);
  }

  async get(id: number) {
    const repo = this.repo();
    const row = await repo.findById(id);
    if (!row) throw new AppError('NOT_FOUND', '找不到这份合同。请返回列表刷新后再打开。');
    const [opportunityIds, parties, items, installments, receivedTotal, shipments] =
      await Promise.all([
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
    const receivableTarget = contractReceivableTargetCents(row);
    const missingRoles = items.length
      ? REQUIRED_SIGN_PARTY_ROLES.filter((role) => !parties.some((party) => party.role === role))
      : [];
    const warnings: string[] = [];
    if (row.status === 'draft') {
      if (missingRoles.length > 0) {
        warnings.push('合同已有产品明细，签署前需要指定最终用户，否则无法生成设备台账');
      }
      if (items.length === 0) warnings.push('尚无产品明细');
      else if (itemTotal !== row.amount_cents) warnings.push('明细总额与合同金额不一致');
      if (installments.length === 0) warnings.push('尚无回款计划');
      else if (plannedTotal !== receivableTarget) warnings.push('回款计划总额与实际合同额不一致');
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
        outstandingCents: Math.max(0, receivableTarget - receivedTotal),
        amountDifferenceCents: items.length === 0 ? null : itemTotal - row.amount_cents,
        planDifferenceCents: installments.length === 0 ? null : plannedTotal - receivableTarget,
        missingRoles,
      },
      warnings,
      shipments: shipments.map(toPublicShipment),
    };
  }

  /**
   * A non-blocking, server-sourced checklist shown before a user completes a contract.
   * The completion action remains the authority for state, payment, audit, and concurrency rules.
   */
  async completionCheck(id: number) {
    const repo = this.repo();
    const row = await repo.findById(id);
    if (!row) throw new AppError('NOT_FOUND', '找不到这份合同。请返回列表刷新后再打开。');
    const [opportunityIds, parties, items, shipments, receivedCents, assets] = await Promise.all([
      repo.opportunityIds(id),
      repo.parties(id),
      repo.items(id),
      repo.shipments(id),
      repo.effectiveReceivedCents(id),
      repo.completionAssets(id),
    ]);
    const missingItems: Array<{
      key:
        | 'title'
        | 'buyer'
        | 'end_user'
        | 'opportunity'
        | 'items'
        | 'item_fields'
        | 'shipment'
        | 'shipment_fields'
        | 'warranty_start'
        | 'warranty_end'
        | 'asset_serial_no'
        | 'payment_settlement';
      label: string;
    }> = [];
    const addMissing = (key: (typeof missingItems)[number]['key'], label: string) => {
      missingItems.push({ key, label });
    };

    if (!row.title.trim() || row.title === '未命名合同') addMissing('title', '合同主题');
    if (!parties.some((party) => party.role === 'buyer')) addMissing('buyer', '合同甲方（机构）');
    if (!parties.some((party) => party.role === 'end_user')) addMissing('end_user', '实际使用者');
    if (opportunityIds.length === 0) addMissing('opportunity', '关联销售机会');

    if (items.length === 0) {
      addMissing('items', '产品明细');
    } else {
      for (const item of items) {
        const fields = [
          !item.brand_snapshot.trim() || item.brand_snapshot === '—' ? '品牌' : null,
          !item.model_snapshot.trim() || item.model_snapshot === '—' ? '型号' : null,
          !item.description.trim() || item.description === '—' ? '产品名称' : null,
        ].filter((field): field is string => Boolean(field));
        if (fields.length > 0) {
          addMissing('item_fields', `产品明细第 ${item.seq_no} 行：${fields.join('、')}`);
        }
      }
      if (items.some((item) => !item.specified_warranty_start_date)) {
        addMissing('warranty_start', '质保起始日期');
        addMissing('warranty_end', '质保截止日期');
      }
      if (assets.length === 0) {
        addMissing('asset_serial_no', '设备序列号（尚未生成设备台账）');
      } else {
        const missingSerialCount = assets.filter((asset) => !asset.serial_no?.trim()).length;
        if (missingSerialCount > 0) {
          addMissing('asset_serial_no', `设备序列号（${missingSerialCount} 台未填写）`);
        }
      }
    }

    if (shipments.length === 0) {
      addMissing('shipment', '发货记录');
    } else {
      for (const [index, shipment] of shipments.entries()) {
        const fields = [
          !shipment.tracking_no?.trim() ? '快递单号' : null,
          !shipment.shipped_at ? '发货时间' : null,
          !shipment.recipient_address?.trim() ? '收件地址' : null,
          !shipment.recipient_contact?.trim() ? '收件联系人' : null,
        ].filter((field): field is string => Boolean(field));
        if (fields.length > 0) {
          addMissing('shipment_fields', `第 ${index + 1} 条发货记录：${fields.join('、')}`);
        }
      }
    }

    const receivableTarget = contractReceivableTargetCents(row);
    const outstandingCents = Math.max(0, receivableTarget - receivedCents);
    const settled = outstandingCents === 0;
    if (!settled)
      addMissing('payment_settlement', `回款未结清（尚差 ${formatYuan(outstandingCents)} 元）`);

    return {
      rowVersion: row.row_version,
      isComplete: missingItems.length === 0,
      missingItems,
      payment: {
        amountCents: receivableTarget,
        receivedCents,
        outstandingCents,
        settled,
      },
    };
  }

  async listReceivables(input: {
    q?: string;
    outstandingOnly?: boolean;
    orderByOutstanding?: boolean;
    includeBuyer?: boolean;
    page: number;
    pageSize: number;
  }) {
    const repo = this.repo();
    const { rows, total } = await repo.listReceivables({
      ...input,
      q: input.q ? escapeLike(input.q.trim()) : undefined,
    });
    const partyNames = input.includeBuyer ? await repo.partyNames(rows.map((row) => row.id)) : null;
    return {
      items: rows.map((row) => ({
        ...toPublicContract(row),
        buyerName: partyNames?.buyerNames.get(row.id) ?? null,
        receivedTotalCents: row.received_cents,
        outstandingCents: Math.max(0, contractReceivableTargetCents(row) - row.received_cents),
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
    hasOverdue?: boolean;
    archived?: boolean;
    sort?: string;
    includeBuyer?: boolean;
    page: number;
    pageSize: number;
    nowIso: string;
  }) {
    const shipmentCutoff = new Date(
      Date.parse(`${shanghaiToday(input.nowIso)}T00:00:00Z`) - 90 * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    const { rows, total } = await this.repo().list({
      ...input,
      shipmentCutoff,
      q: input.q ? escapeLike(input.q.trim()) : undefined,
      sortColumn: contractSortColumn(input.sort),
    });
    const contractIds = rows.map((row) => row.id);
    const ownerAccountIds = [...new Set(rows.map((row) => row.owner_account_id))];
    const repo = this.repo();
    const [partyNames, opportunityTitles, receivedTotals, warrantyRows, ownerNames] =
      await Promise.all([
        repo.partyNames(contractIds),
        repo.opportunityTitles(contractIds),
        repo.receivedTotals(contractIds),
        repo.itemWarrantyRows(contractIds),
        repo.ownerNames(ownerAccountIds),
      ]);

    const warrantyEndByContract = new Map<number, string>();
    for (const row of warrantyRows) {
      if (row.warranty_start_rule !== 'specified' || !row.specified_warranty_start_date) continue;
      const end = computeWarrantyUntil(row.specified_warranty_start_date, row.warranty_months);
      const current = warrantyEndByContract.get(row.contract_id);
      if (!current || end > current) warrantyEndByContract.set(row.contract_id, end);
    }

    return {
      items: rows.map((row) => {
        const receivedCents = receivedTotals.get(row.id) ?? 0;
        const receivedPct =
          row.actual_amount_cents > 0
            ? Math.min(100, Math.round((receivedCents * 100) / row.actual_amount_cents))
            : 0;
        const opportunity = opportunityTitles.get(row.id);
        return {
          ...toPublicContract(row),
          buyerName: partyNames.buyerNames.get(row.id) ?? null,
          endUserName: partyNames.endUserNames.get(row.id) ?? null,
          endUserOrganizationId: partyNames.endUserOrganizationIds.get(row.id) ?? null,
          opportunityTitle: opportunity?.title ?? null,
          opportunityExtraCount: opportunity?.extra ?? 0,
          warrantyEnd: warrantyEndByContract.get(row.id) ?? null,
          receivedCents,
          receivedPct,
          ownerName: ownerNames.get(row.owner_account_id) ?? `账号 #${row.owner_account_id}`,
        };
      }),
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
        yearStart: window.yearStart,
        yearEndExclusive: window.yearEndExclusive,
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
      yearSignedActualCents: summary.yearSignedActualCents,
      warrantyExpiringCount,
    };
  }

  async receivableSummary(nowIso: string) {
    const window = receivableMonthKeys(nowIso);
    const collectionPeriods = receivableCollectionPeriods(nowIso);
    const [summary, collectionRows] = await Promise.all([
      this.repo().receivableSummary({
        monthStart: `${window.keys[0]}-01`,
        monthEndExclusive: window.endExclusive,
      }),
      Promise.all(
        collectionPeriods.map(({ start, endExclusive }) =>
          this.repo().receivableCollectionPeriod({ start, endExclusive }),
        ),
      ),
    ]);
    const signedByMonth = new Map(
      summary.signedByMonth.map((row) => [row.month, row.signed_cents]),
    );
    const receivedBySignedMonth = new Map(
      summary.receivedBySignedMonth.map((row) => [row.month, row.received_cents]),
    );
    const receivedByActualMonth = new Map(
      summary.receivedByActualMonth.map((row) => [row.month, row.received_cents]),
    );
    const outstandingTotalCents = Math.max(
      0,
      summary.totals.contract_total_cents - summary.totals.received_total_cents,
    );
    return {
      asOf: window.asOf,
      contractCount: summary.totals.contract_count,
      paidContractCount: summary.totals.paid_contract_count,
      partialContractCount: summary.totals.partial_contract_count,
      outstandingContractCount: summary.totals.outstanding_contract_count,
      contractTotalCents: summary.totals.contract_total_cents,
      receivedTotalCents: summary.totals.received_total_cents,
      outstandingTotalCents,
      months: window.keys.map((month) => ({
        month,
        signedCents: signedByMonth.get(month) ?? 0,
        receivedCents: receivedBySignedMonth.get(month) ?? 0,
        actualReceivedCents: receivedByActualMonth.get(month) ?? 0,
      })),
      collectionPeriods: collectionPeriods.map((period, index) => {
        const row = collectionRows[index]!;
        return {
          key: period.key,
          dueCents: row.due_cents,
          receivedCents: row.received_cents,
          dueCount: row.due_count,
          receivedCount: row.received_count,
        };
      }),
    };
  }

  async create(
    input: ServiceBase & {
      title?: string;
      amountCents?: number;
      actualAmountCents?: number;
      ownerAccountId?: number;
      paymentTerms?: string | null;
      deliveryRequirement?: string | null;
      acceptanceRequirement?: string | null;
      opportunityIds?: number[];
    },
  ) {
    // Validate linked opportunities exist and are not closed.
    const uniqueOppIds = [...new Set(input.opportunityIds ?? [])];
    for (const oppId of uniqueOppIds) {
      const opp = await this.db
        .prepare('SELECT status FROM opportunity WHERE id = ? AND archived_at IS NULL')
        .bind(oppId)
        .first<{ status: string }>();
      if (!opp) {
        throw new AppError('CONTRACT_LINKED_OPPORTUNITY_INVALID', '所选销售机会不存在，请重新选择');
      }
      if (opp.status === 'won' || opp.status === 'lost') {
        throw new AppError(
          'CONTRACT_LINKED_OPPORTUNITY_INVALID',
          `所选销售机会已「${labelOf(OPPORTUNITY_STATUS_LABELS, opp.status)}」，不能再关联合同。请选择进行中的销售机会。`,
        );
      }
    }

    const contractNo = await allocateContractNo(this.db, input.now);
    const amountCents = input.amountCents ?? 0;
    const actualAmountCents = input.actualAmountCents ?? amountCents;
    const insert = await this.db
      .prepare(
        `INSERT INTO contract (
           contract_no, title, amount_cents, actual_amount_cents, owner_account_id, payment_terms,
           delivery_requirement, acceptance_requirement, created_by_account_id,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        contractNo,
        defaultText(input.title, '未命名合同'),
        amountCents,
        actualAmountCents,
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
      after: {
        contractNo,
        title: input.title?.trim() || '未命名合同',
        amountCents,
        actualAmountCents,
      },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db
      .prepare(statement.sql)
      .bind(...statement.params)
      .run();
    return this.get(id);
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

  async patch(
    input: ServiceBase & {
      id: number;
      title?: string;
      ownerAccountId?: number;
      paymentTerms?: string | null;
      deliveryRequirement?: string | null;
      acceptanceRequirement?: string | null;
      completionNote?: string | null;
      amountCents?: number;
      actualAmountCents?: number;
      rowVersion: number;
    },
  ) {
    const repo = this.repo();
    const current = await repo.findById(input.id);
    if (!current || current.archived_at)
      throw new AppError('NOT_FOUND', '找不到这份合同。请返回列表刷新后再打开。');
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const terminal = current.status === 'completed' || current.status === 'cancelled';
    if (terminal) {
      throw new AppError(
        'CONTRACT_TERMINAL_EDIT_FORBIDDEN',
        `「${labelOf(CONTRACT_STATUS_LABELS, current.status)}」合同不能再改内容。如需调整，请作废后重建。`,
      );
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

    const nextAmountCents = input.amountCents ?? current.amount_cents;
    const nextActualAmountCents =
      input.actualAmountCents ??
      (input.amountCents !== undefined && current.actual_amount_cents === current.amount_cents
        ? nextAmountCents
        : current.actual_amount_cents);
    const actualAmountTouched =
      input.actualAmountCents !== undefined ||
      nextActualAmountCents !== current.actual_amount_cents;
    if (signedLocked && nextActualAmountCents <= 0) {
      throw new AppError(
        'CONTRACT_ZERO_AMOUNT_NOT_SIGNABLE',
        '已签署合同的实际合同额必须大于 0 元。',
      );
    }

    const activeInstallments = actualAmountTouched
      ? (await repo.installments(current.id)).filter((item) => item.cancelled_at === null)
      : [];
    const activePlanTotal = activeInstallments.reduce((sum, item) => sum + item.amount_cents, 0);
    const targetInstallment = activeInstallments.at(-1);
    const targetAmountCents = targetInstallment
      ? targetInstallment.amount_cents + nextActualAmountCents - activePlanTotal
      : null;
    if (targetAmountCents !== null && targetAmountCents <= 0) {
      throw new AppError(
        'PAYMENT_PLAN_TOTAL_MISMATCH',
        '实际合同额调整幅度超过末期回款计划金额，请先重新安排回款计划。',
      );
    }

    if (actualAmountTouched) {
      const receivedTotal = await repo.effectiveReceivedCents(current.id);
      if (receivedTotal > nextActualAmountCents) {
        throw new AppError(
          'PAYMENT_OVER_RECEIPT',
          `实际合同额不能低于已收金额 ${formatYuan(receivedTotal)} 元。`,
        );
      }
      if (targetInstallment && targetAmountCents !== null) {
        const targetReceived = await this.db
          .prepare(
            `SELECT COALESCE(SUM(r.amount_cents), 0) AS total
             FROM payment_receipt r
             WHERE r.payment_installment_id = ? AND ${EFFECTIVE_RECEIPT_WHERE_CLAUSE}`,
          )
          .bind(targetInstallment.id)
          .first<{ total: number }>();
        if ((targetReceived?.total ?? 0) > targetAmountCents) {
          throw new AppError(
            'PAYMENT_OVER_RECEIPT',
            `实际合同额调整后，末期计划金额不能低于该期已收金额 ${formatYuan(targetReceived?.total ?? 0)} 元。`,
          );
        }
      }
    }

    const guards = [
      { table: 'contract', id: current.id, expectedRowVersion: input.rowVersion },
      ...(targetInstallment
        ? [
            {
              table: 'payment_installment',
              id: targetInstallment.id,
              expectedRowVersion: targetInstallment.row_version,
            },
          ]
        : []),
    ];
    const amountGuardSql: string[] = [];
    const amountGuardParams: unknown[] = [];
    if (actualAmountTouched) {
      if (targetInstallment) {
        amountGuardSql.push(
          '(SELECT COUNT(*) FROM payment_installment WHERE contract_id = ? AND cancelled_at IS NULL) = ?',
          '(SELECT COALESCE(SUM(amount_cents), 0) FROM payment_installment WHERE contract_id = ? AND cancelled_at IS NULL) = ?',
        );
        amountGuardParams.push(current.id, activeInstallments.length, current.id, activePlanTotal);
      }
      amountGuardSql.push(
        `? >= COALESCE((SELECT SUM(r.amount_cents) FROM payment_receipt r
          JOIN payment_installment i ON i.id = r.payment_installment_id
          WHERE i.contract_id = ? AND ${EFFECTIVE_RECEIPT_WHERE_CLAUSE}), 0)`,
      );
      amountGuardParams.push(nextActualAmountCents, current.id);
      if (targetInstallment && targetAmountCents !== null) {
        amountGuardSql.push(
          `? >= COALESCE((SELECT SUM(r.amount_cents) FROM payment_receipt r
            WHERE r.payment_installment_id = ? AND ${EFFECTIVE_RECEIPT_WHERE_CLAUSE}), 0)`,
        );
        amountGuardParams.push(targetAmountCents, targetInstallment.id);
      }
    }
    const statement = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'contract.update',
      entityType: 'contract',
      entityId: current.id,
      before: {
        title: current.title,
        amountCents: current.amount_cents,
        actualAmountCents: current.actual_amount_cents,
      },
      after: {
        title: input.title === undefined ? current.title : input.title.trim(),
        amountCents: nextAmountCents,
        actualAmountCents: nextActualAmountCents,
        ...(targetInstallment && targetAmountCents !== null
          ? {
              adjustedInstallmentId: targetInstallment.id,
              adjustedInstallmentAmountCents: targetAmountCents,
            }
          : {}),
      },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards,
      ...(actualAmountTouched
        ? {
            requireCondition: {
              sql: amountGuardSql.join('\n              AND '),
              params: amountGuardParams,
            },
          }
        : {}),
    });
    const statements: D1PreparedStatement[] = [
      this.db.prepare(statement.sql).bind(...statement.params),
      this.db
        .prepare(
          `UPDATE contract SET title = ?, owner_account_id = ?, payment_terms = ?,
             delivery_requirement = ?, acceptance_requirement = ?, completion_note = ?,
             amount_cents = ?, actual_amount_cents = ?, updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
        )
        .bind(
          input.title === undefined ? current.title : input.title.trim(),
          input.ownerAccountId ?? current.owner_account_id,
          input.paymentTerms === undefined
            ? current.payment_terms
            : input.paymentTerms?.trim() || null,
          input.deliveryRequirement === undefined
            ? current.delivery_requirement
            : input.deliveryRequirement?.trim() || null,
          input.acceptanceRequirement === undefined
            ? current.acceptance_requirement
            : input.acceptanceRequirement?.trim() || null,
          input.completionNote === undefined
            ? current.completion_note
            : input.completionNote?.trim() || null,
          nextAmountCents,
          nextActualAmountCents,
          input.now,
          input.id,
          input.rowVersion,
        ),
    ];
    if (targetInstallment && targetAmountCents !== null) {
      statements.push(
        this.db
          .prepare(
            `UPDATE payment_installment
             SET amount_cents = ?, updated_at = ?, row_version = row_version + 1
             WHERE id = ? AND row_version = ? AND cancelled_at IS NULL`,
          )
          .bind(targetAmountCents, input.now, targetInstallment.id, targetInstallment.row_version),
      );
    }
    try {
      await runGuardedBatch(this.db, statements);
    } catch (error) {
      if (error instanceof AppError && error.code === 'STALE_WRITE' && actualAmountTouched) {
        const receivedTotal = await repo.effectiveReceivedCents(current.id);
        if (receivedTotal > nextActualAmountCents) {
          throw new AppError(
            'PAYMENT_OVER_RECEIPT',
            `实际合同额不能低于已收金额 ${formatYuan(receivedTotal)} 元。`,
          );
        }
      }
      throw error;
    }
    return this.get(input.id);
  }

  private async loadMutable(id: number, rowVersion: number): Promise<ContractRow> {
    const current = await this.repo().findById(id);
    if (!current || current.archived_at)
      throw new AppError('NOT_FOUND', '找不到这份合同。请返回列表刷新后再打开。');
    if (current.row_version !== rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    return current;
  }

  /** Draft-only replacement of the linked opportunity set. */
  async replaceOpportunities(
    input: ServiceBase & {
      id: number;
      opportunityIds: number[];
      rowVersion: number;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'draft') {
      throw new AppError(
        'CONTRACT_STATUS_TRANSITION_INVALID',
        '合同已签署，不能再改关联的销售机会。如需调整，请作废后重建。',
      );
    }
    const uniqueIds = [...new Set(input.opportunityIds)];
    for (const oppId of uniqueIds) {
      const opp = await this.db
        .prepare('SELECT status FROM opportunity WHERE id = ? AND archived_at IS NULL')
        .bind(oppId)
        .first<{ status: string }>();
      if (!opp || opp.status === 'won' || opp.status === 'lost') {
        throw new AppError(
          'CONTRACT_LINKED_OPPORTUNITY_INVALID',
          '所选销售机会已成交或已失败，不能再关联合同。请选择进行中的销售机会。',
        );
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
        .prepare(
          'UPDATE contract SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?',
        )
        .bind(input.now, current.id, input.rowVersion),
    ];
    await runGuardedBatch(this.db, statements);
    return this.get(input.id);
  }

  /** Draft-only replacement of parties; snapshots are user-confirmable. */
  async replaceParties(
    input: ServiceBase & {
      id: number;
      parties: Array<{
        organizationUnitId: number;
        role: string;
        nameSnapshot: string;
        addressSnapshot?: string | null;
        contactSnapshot?: string | null;
      }>;
      rowVersion: number;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'draft') {
      throw new AppError(
        'CONTRACT_STATUS_TRANSITION_INVALID',
        '合同已不是草稿，不能再改合同方。请在草稿阶段改好。',
      );
    }
    const seen = new Set<string>();
    for (const party of input.parties) {
      const key = `${party.organizationUnitId}:${party.role}`;
      if (seen.has(key)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `「${party.nameSnapshot}」已经是${labelOf(CONTRACT_PARTY_ROLE_LABELS, party.role)}，不要重复添加`,
        );
      }
      seen.add(key);
      const org = await this.db
        .prepare('SELECT id FROM organization_unit WHERE id = ?')
        .bind(party.organizationUnitId)
        .first<{ id: number }>();
      if (!org) throw new AppError('NOT_FOUND', '所选机构不存在，请重新选择合同方');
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
        .prepare(
          'UPDATE contract SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?',
        )
        .bind(input.now, current.id, input.rowVersion),
    );
    const audit = this.guardedContractAudit({
      ...input,
      action: 'contract.parties',
      entityId: current.id,
      after: { count: input.parties.length },
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    await runGuardedBatch(this.db, statements);
    return this.get(input.id);
  }

  /**
   * Draft-only replacement of line items with row-level math validation.
   *
   * Contract amounts are explicit contract fields. Line-item totals remain
   * independent draft data and are compared with the contract amount when the
   * contract is signed; replacing items must not silently rewrite either
   * amount field.
   */
  async replaceItems(
    input: ServiceBase & {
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
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'draft') {
      throw new AppError(
        'CONTRACT_STATUS_TRANSITION_INVALID',
        '合同已签署，不能再改产品明细。如需调整，请作废后重建。',
      );
    }
    const seenSeq = new Set<number>();
    let itemTotalCents = 0;
    for (const item of input.items) {
      if (seenSeq.has(item.seqNo)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `产品明细里有重复的行号 ${item.seqNo}，请改成不重复后再保存`,
          {
            items: String(item.seqNo),
          },
        );
      }
      seenSeq.add(item.seqNo);
      const line = (item.quantity ?? 1) * (item.unitPriceCents ?? 0);
      if (!Number.isSafeInteger(line)) {
        throw new AppError(
          'CONTRACT_ITEM_AMOUNT_MISMATCH',
          `第 ${item.seqNo} 行金额太大，系统存不下，请核对数量和单价`,
        );
      }
      itemTotalCents += line;
      if (!Number.isSafeInteger(itemTotalCents)) {
        throw new AppError(
          'CONTRACT_ITEM_AMOUNT_MISMATCH',
          '产品明细总金额太大，系统存不下，请核对数量和单价',
        );
      }
      if (item.warrantyStartRule === 'specified' && !item.specifiedWarrantyStartDate) {
        throw new AppError(
          'VALIDATION_ERROR',
          `第 ${item.seqNo} 行选择了指定质保起算日，请补上具体日期`,
          {
            items: String(item.seqNo),
          },
        );
      }
      if (item.productId) {
        const product = await this.db
          .prepare('SELECT is_active FROM product WHERE id = ?')
          .bind(item.productId)
          .first<{ is_active: number }>();
        if (!product || product.is_active !== 1) {
          throw new AppError('VALIDATION_ERROR', '所选产品不存在或已停用，请从产品目录重新选择', {
            items: String(item.productId),
          });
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
        .prepare(
          `UPDATE contract
           SET updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ?`,
        )
        .bind(input.now, current.id, input.rowVersion),
    );
    const audit = this.guardedContractAudit({
      ...input,
      action: 'contract.items',
      entityId: current.id,
      after: {
        count: input.items.length,
        itemTotalCents,
      },
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    await runGuardedBatch(this.db, statements);
    return this.get(input.id);
  }

  /**
   * Correct the common warranty dates without reopening commercial line-item
   * editing.  Existing active assets generated from these items follow the
   * correction, so the contract and equipment views stay consistent.
   */
  async updateWarranty(
    input: ServiceBase & {
      id: number;
      warrantyStart: string | null;
      warrantyEnd: string | null;
      rowVersion: number;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (['completed', 'cancelled'].includes(current.status)) {
      throw new AppError(
        'CONTRACT_TERMINAL_EDIT_FORBIDDEN',
        '已完成或已作废的合同不能再改质保信息。如需调整，请作废后重建。',
      );
    }
    if (Boolean(input.warrantyStart) !== Boolean(input.warrantyEnd)) {
      throw new AppError('VALIDATION_ERROR', '质保起始和截止日期请同时填写，或同时清空。');
    }

    let warrantyMonths = 0;
    if (input.warrantyStart && input.warrantyEnd) {
      if (input.warrantyEnd < input.warrantyStart) {
        throw new AppError('VALIDATION_ERROR', '质保截止日期不能早于质保起始日期。');
      }
      const start = input.warrantyStart.split('-').map(Number);
      const end = input.warrantyEnd.split('-').map(Number);
      warrantyMonths = ((end[0] ?? 0) - (start[0] ?? 0)) * 12 + ((end[1] ?? 0) - (start[1] ?? 0));
      if (
        warrantyMonths > 240 ||
        computeWarrantyUntil(input.warrantyStart, warrantyMonths) !== input.warrantyEnd
      ) {
        throw new AppError(
          'VALIDATION_ERROR',
          '质保起止日期需构成完整月数，且期限不能超过 20 年。',
        );
      }
    }

    const items = await this.repo().items(current.id);
    if (items.length === 0) {
      throw new AppError('VALIDATION_ERROR', '请先添加产品明细，再填写质保信息。');
    }

    const audit = this.guardedContractAudit({
      ...input,
      action: 'contract.warranty.update',
      entityId: current.id,
      after: {
        warrantyStart: input.warrantyStart,
        warrantyEnd: input.warrantyEnd,
        warrantyMonths,
        itemCount: items.length,
      },
    });
    const specified = input.warrantyStart !== null;
    const statements: D1PreparedStatement[] = [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(
          `UPDATE contract_item
           SET warranty_months = ?, warranty_start_rule = ?, specified_warranty_start_date = ?, updated_at = ?
           WHERE contract_id = ?`,
        )
        .bind(
          warrantyMonths,
          specified ? 'specified' : 'installation',
          input.warrantyStart,
          input.now,
          current.id,
        ),
      this.db
        .prepare(
          `UPDATE asset
           SET warranty_start_date = CASE WHEN ? IS NULL THEN COALESCE(install_date, delivery_date) ELSE ? END,
               warranty_until = CASE WHEN ? IS NULL THEN COALESCE(install_date, delivery_date) ELSE ? END,
               updated_at = ?, row_version = row_version + 1
           WHERE archived_at IS NULL AND lifecycle_status != 'retired'
             AND contract_item_id IN (SELECT id FROM contract_item WHERE contract_id = ?)`,
        )
        .bind(
          input.warrantyStart,
          input.warrantyStart,
          input.warrantyStart,
          input.warrantyEnd,
          input.now,
          current.id,
        ),
      this.db
        .prepare(
          `UPDATE contract SET updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
        )
        .bind(input.now, current.id, input.rowVersion),
    ];
    await runGuardedBatch(this.db, statements);
    return this.get(input.id);
  }

  /** Deprecated: Replaced by Delivery module */
  async replaceShipments(_input: unknown) {
    throw new AppError(
      'DELIVERY_DISPATCH_CONFLICT',
      '旧版发货整组覆盖接口已停用，请使用统一发货记录入口',
    );
  }

  /**
   * Signing: draft → signed. Product lines require an end_user so asset placeholders can be created.
   */
  async sign(
    input: ServiceBase & {
      id: number;
      signDate: string;
      effectiveDate?: string | null;
      markLinkedOpportunitiesWon?: boolean;
      rowVersion: number;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'draft') {
      throw new AppError(
        'CONTRACT_STATUS_TRANSITION_INVALID',
        `只有草稿合同可以签署。当前是「${labelOf(CONTRACT_STATUS_LABELS, current.status)}」，请打开对应草稿或新建合同。`,
      );
    }

    const items = await this.repo().items(current.id);
    if (current.amount_cents <= 0) {
      throw new AppError(
        'CONTRACT_ZERO_AMOUNT_NOT_SIGNABLE',
        '合同金额是 0 元，不能签署。请先填写合同金额。',
      );
    }
    const receivableTarget = contractReceivableTargetCents(current);
    if (receivableTarget <= 0) {
      throw new AppError(
        'CONTRACT_ZERO_AMOUNT_NOT_SIGNABLE',
        '实际合同额是 0 元，不能签署。请先填写实际合同额。',
      );
    }
    if (items.length > 0) {
      const itemTotal = items.reduce((total, item) => total + item.amount_cents, 0);
      if (!Number.isSafeInteger(itemTotal) || itemTotal !== current.amount_cents) {
        throw new AppError(
          'CONTRACT_TOTAL_MISMATCH',
          `产品明细合计 ${formatYuan(itemTotal)}，合同金额 ${formatYuan(current.amount_cents)}，两边必须一致。请改明细或合同金额后再签署。`,
        );
      }
    }
    const assetGeneratingItems = await this.db
      .prepare(
        `SELECT ci.id
         FROM contract_item ci
         JOIN product p ON p.id = ci.product_id
         WHERE ci.contract_id = ? AND p.creates_customer_asset = 1`,
      )
      .bind(current.id)
      .all<{ id: number }>();
    if (assetGeneratingItems.results.length > 0) {
      const endUser = await this.db
        .prepare(
          `SELECT organization_unit_id FROM contract_party WHERE contract_id = ? AND role = 'end_user' LIMIT 1`,
        )
        .bind(current.id)
        .first<{ organization_unit_id: number }>();
      if (!endUser) {
        throw new AppError(
          'CONTRACT_SIGN_INCOMPLETE',
          '合同包含需要生成设备台账的产品，签署前需要指定最终用户',
        );
      }
    }

    const markWon = input.markLinkedOpportunitiesWon !== false;
    const winnables = await this.repo().winnableOpportunities(current.id);
    const planSummary = await this.db
      .prepare(
        `SELECT
           COUNT(CASE WHEN cancelled_at IS NULL THEN 1 END) AS active_count,
           COALESCE(SUM(CASE WHEN cancelled_at IS NULL THEN amount_cents ELSE 0 END), 0) AS active_total,
           COALESCE(MAX(seq_no), 0) AS max_seq
         FROM payment_installment WHERE contract_id = ?`,
      )
      .bind(current.id)
      .first<{ active_count: number; active_total: number; max_seq: number }>();
    const activePlanCount = planSummary?.active_count ?? 0;
    const activePlanTotal = planSummary?.active_total ?? 0;
    if (activePlanCount > 0 && activePlanTotal !== receivableTarget) {
      throw new AppError(
        'PAYMENT_PLAN_TOTAL_MISMATCH',
        `未取消回款计划合计 ${formatYuan(activePlanTotal)}，实际合同额 ${formatYuan(receivableTarget)}，两边必须一致。请先调整回款计划再签署。`,
      );
    }

    const statements: D1PreparedStatement[] = [];
    if (activePlanCount === 0) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO payment_installment (contract_id, seq_no, name, due_date, amount_cents, created_at, updated_at)
             VALUES (?, ?, '合同到款', ?, ?, ?, ?)`,
          )
          .bind(
            current.id,
            (planSummary?.max_seq ?? 0) + 1,
            input.signDate,
            receivableTarget,
            input.now,
            input.now,
          ),
      );
    }
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: markWon ? 'contract.sign_with_win' : 'contract.sign',
      entityType: 'contract',
      entityId: current.id,
      before: { status: 'draft' },
      after: {
        status: 'signed',
        signDate: input.signDate,
        wonOpportunities: winnables.map((o) => o.id),
      },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'contract', id: current.id, expectedRowVersion: input.rowVersion }],
      requireCondition: {
        sql: `(SELECT COALESCE(SUM(amount_cents), 0) FROM payment_installment
               WHERE contract_id = ? AND cancelled_at IS NULL)
              = (SELECT actual_amount_cents FROM contract WHERE id = ?)`,
        params: [current.id, current.id],
      },
    });
    statements.push(this.db.prepare(audit.sql).bind(...audit.params));
    statements.push(
      this.db
        .prepare(
          `UPDATE contract SET status = 'signed', sign_date = ?, effective_date = COALESCE(?, effective_date),
             updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND status = 'draft' AND archived_at IS NULL`,
        )
        .bind(input.signDate, input.effectiveDate ?? null, input.now, current.id, input.rowVersion),
    );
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
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        const latest = await this.repo().findById(current.id);
        if (latest?.row_version === input.rowVersion && latest.status === 'draft') {
          const latestPlan = await this.db
            .prepare(
              `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payment_installment
               WHERE contract_id = ? AND cancelled_at IS NULL`,
            )
            .bind(current.id)
            .first<{ total: number }>();
          if ((latestPlan?.total ?? 0) !== contractReceivableTargetCents(latest)) {
            throw new AppError(
              'PAYMENT_PLAN_TOTAL_MISMATCH',
              '回款计划在签署过程中发生变化，请核对计划总额后重试',
            );
          }
        }
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw error;
    }
    const assetWarnings = await this.autoGenerateAssetsFromContract(input, current.id);
    const signed = await this.get(input.id);
    return assetWarnings.length
      ? { ...signed, warnings: [...signed.warnings, ...assetWarnings] }
      : signed;
  }

  /** After sign, create placeholder assets per contract line (serial no. filled later). */
  private async autoGenerateAssetsFromContract(
    input: ServiceBase,
    contractId: number,
  ): Promise<string[]> {
    const warnings: string[] = [];
    const endUser = await this.db
      .prepare(
        `SELECT organization_unit_id FROM contract_party WHERE contract_id = ? AND role = 'end_user' LIMIT 1`,
      )
      .bind(contractId)
      .first<{ organization_unit_id: number }>();
    if (!endUser) {
      const count = await this.db
        .prepare(
          `SELECT COUNT(*) AS count
           FROM contract_item ci
           JOIN product p ON p.id = ci.product_id
           WHERE ci.contract_id = ? AND p.creates_customer_asset = 1`,
        )
        .bind(contractId)
        .first<{ count: number }>();
      if ((count?.count ?? 0) > 0) {
        warnings.push('未指定最终用户，已跳过设备台账占位');
      }
      return warnings;
    }

    const items = await this.repo().items(contractId);
    const generatingRows = await this.db
      .prepare(
        `SELECT ci.id
         FROM contract_item ci
         JOIN product p ON p.id = ci.product_id
         WHERE ci.contract_id = ? AND p.creates_customer_asset = 1`,
      )
      .bind(contractId)
      .all<{ id: number }>();
    const generatingItemIds = new Set(generatingRows.results.map((row) => row.id));
    const assetService = new AssetService(this.db);
    const assetRepo = new AssetRepository(this.db);

    for (const item of items) {
      if (!generatingItemIds.has(item.id)) continue;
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
          skipItems: true,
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
      throw new AppError(
        'CONTRACT_STATUS_TRANSITION_INVALID',
        '只有已签署的合同才能开始执行。请先签署。',
      );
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
    await this.db
      .prepare(statement.sql)
      .bind(...statement.params)
      .run();
    return this.get(input.id);
  }

  async complete(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      completionNote?: string;
      overrideUnmetConditions?: boolean;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'performing') {
      throw new AppError(
        'CONTRACT_STATUS_TRANSITION_INVALID',
        '只有执行中的合同才能完成。请先开始执行。',
      );
    }
    const isAdmin = input.actor.is_admin === 1;
    const receivedTotal = await this.repo().effectiveReceivedCents(current.id);
    const settled = receivedTotal >= contractReceivableTargetCents(current);
    const note = input.completionNote?.trim() || null;
    const unmet = !settled;
    if (unmet) {
      const canOverride = isAdmin && Boolean(input.overrideUnmetConditions) && Boolean(note);
      if (!canOverride) {
        throw new AppError(
          'CONTRACT_HAS_EFFECTIVE_RECEIPTS',
          '到款还没达到实际合同额，不能完成。管理员可填写原因后提前完成。',
        );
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
      before: { status: 'performing', receivedTotal, settled },
      after: { status: 'completed', note },
      reason: note,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db
      .prepare(statement.sql)
      .bind(...statement.params)
      .run();
    return this.get(input.id);
  }

  async cancel(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      reason: string;
      forceWithOutstandingFinancialRecords?: boolean;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status === 'completed' || current.status === 'cancelled') {
      throw new AppError(
        'CONTRACT_TERMINAL_EDIT_FORBIDDEN',
        `「${labelOf(CONTRACT_STATUS_LABELS, current.status)}」合同不能再作废。`,
      );
    }
    const hasReceipts = await this.repo().hasEffectiveReceipts(current.id);
    if (
      hasReceipts &&
      !(input.actor.is_admin === 1 && input.forceWithOutstandingFinancialRecords)
    ) {
      throw new AppError(
        'CONTRACT_HAS_EFFECTIVE_RECEIPTS',
        '这份合同已经有到款记录。作废需要管理员再次确认。',
        {
          forceWithOutstandingFinancialRecords: 'true',
        },
      );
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
    await this.db
      .prepare(statement.sql)
      .bind(...statement.params)
      .run();
    return this.get(input.id);
  }

  async archive(
    input: ServiceBase & { id: number; rowVersion: number; restore: boolean; reason: string },
  ) {
    const current = await this.repo().findById(input.id);
    if (!current) throw new AppError('NOT_FOUND', '找不到这份合同。请返回列表刷新后再打开。');
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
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
    await this.db
      .prepare(statement.sql)
      .bind(...statement.params)
      .run();
    return this.get(input.id);
  }
}
