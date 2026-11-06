import { ReceivableAnalysisRepository } from '../../db/repositories/receivable-analysis.repository';
import { deriveStatus } from '../../db/repositories/payment.repository';
import { CONTRACT_ITEM_REMAINING_QTY_SQL } from '../../lib/delivery-sql';
import { opportunityStoredSnapshot } from '../../db/transaction/opportunity-audit';
import { contractChildAudit } from '../../db/transaction/contract-audit';
import { assetStoredSnapshot } from '../../db/transaction/asset-audit';
import {
  CONTRACT_PARTY_ROLE_LABELS,
  CONTRACT_STATUS_LABELS,
  OPPORTUNITY_STATUS_LABELS,
  REQUIRED_SIGN_PARTY_ROLES,
  TRACKING_STATUS_PRESETS,
  formatYuan,
  labelOf,
  type ContractStatus,
  type ContractInvoiceType,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import { fulfillmentMode } from '../../lib/fulfillment-mode';
import { shanghaiToday } from '../../lib/payment-status';
import {
  auditStatement,
  guardedAuditStatement,
  auditObjectSql,
} from '../../db/transaction/audit-and-settings';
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
import {
  businessNumberAllocation,
  isBusinessNumberExhausted,
} from '../../db/transaction/business-number';
import { sumLineAmounts } from '../../lib/opportunity-math';
import { computeDeltaPct } from '../../lib/dashboard-math';
import { escapeLike } from '../../lib/query';
import { computeWarrantyUntil } from '../../lib/warranty';
import { AssetService } from '../asset/asset.service';
import { AssetRepository } from '../../db/repositories/asset.repository';
import {
  CONTRACT_RECEIVABLE_TARGET_SQL,
  EFFECTIVE_CONTRACT_RECEIVED_SQL,
  contractReceivableTargetCents,
} from '../../lib/payment-sql';
import {
  contractStockTargets,
  stockLockStatements,
  releaseStockStatements,
} from '../../lib/allocation-sql';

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
    invoiceDate: row.invoice_date,
    invoiceType: row.invoice_type,
    invoiceNumber: row.invoice_number,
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
  const shippedQuantity = Number(row.shipped_quantity ?? 0);
  const remainingQuantity =
    row.remaining_quantity !== undefined
      ? Number(row.remaining_quantity)
      : Math.max(0, row.quantity - shippedQuantity);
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
    requiredDeliveryDate: row.required_delivery_date,
    createsCustomerAsset:
      fulfillmentMode(row.inventory_mode, row.creates_customer_asset) === 'serial',
    shippedQuantity,
    remainingQuantity,
    lockedQuantity: Number(row.locked_quantity ?? 0),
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

const CONTRACT_AUDIT_COLUMNS = {
  id: 'id',
  contractNo: 'contract_no',
  title: 'title',
  status: 'status',
  signDate: 'sign_date',
  effectiveDate: 'effective_date',
  invoiceDate: 'invoice_date',
  invoiceType: 'invoice_type',
  invoiceNumber: 'invoice_number',
  amountCents: 'amount_cents',
  actualAmountCents: 'actual_amount_cents',
  ownerAccountId: 'owner_account_id',
  paymentTerms: 'payment_terms',
  deliveryRequirement: 'delivery_requirement',
  acceptanceRequirement: 'acceptance_requirement',
  completionNote: 'completion_note',
  cancelledReason: 'cancelled_reason',
  rowVersion: 'row_version',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  archivedAt: 'archived_at',
};
export function contractStoredSnapshot(
  overrides: Record<string, { sql: string; params?: unknown[] }> = {},
) {
  return auditObjectSql({
    ...Object.fromEntries(
      Object.entries(CONTRACT_AUDIT_COLUMNS).map(([key, column]) => [key, { sql: `c.${column}` }]),
    ),
    ...overrides,
  });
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
      else if (plannedTotal !== receivableTarget) warnings.push('回款计划总额与合同金额不一致');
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
    nowIso?: string;
    includeClues?: boolean;
    planOverdueDays?: number;
    deliveredUnpaidDays?: number;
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
    const analysis = new ReceivableAnalysisRepository(this.db);
    const facts = input.includeClues ? await analysis.facts(rows.map((row) => row.id)) : null;
    const today = shanghaiToday(input.nowIso ?? new Date().toISOString());
    const buyerExposure =
      input.includeClues && input.includeBuyer ? await analysis.buyerExposure() : [];
    return {
      items: rows.map((row) => {
        const outstandingCents = Math.max(
          0,
          contractReceivableTargetCents(row) - row.received_cents,
        );
        const overdueInstallments = (facts?.installments ?? [])
          .filter((i) => i.contract_id === row.id)
          .flatMap((i) => {
            const state = deriveStatus({
              cancelledAt: i.cancelled_at,
              dueDate: i.due_date,
              amountCents: i.amount_cents,
              receivedCents: i.received,
              todayShanghai: today,
            });
            return state.overdueDays > 0 && state.outstandingCents > 0
              ? [
                  {
                    seqNo: i.seq_no,
                    name: i.name,
                    dueDate: i.due_date,
                    outstandingCents: state.outstandingCents,
                    overdueDays: state.overdueDays,
                  },
                ]
              : [];
          });
        const receiptDate =
          facts?.deliveries.find((d) => d.contract_id === row.id)?.receipt_date ?? null;
        const deliveredUnpaidDays =
          outstandingCents > 0 && receiptDate
            ? Math.max(0, Math.round((Date.parse(today) - Date.parse(receiptDate)) / 86400000))
            : 0;
        const overdueDays = Math.max(0, ...overdueInstallments.map((i) => i.overdueDays));
        return {
          ...toPublicContract(row),
          buyerName: partyNames?.buyerNames.get(row.id) ?? null,
          receivedTotalCents: row.received_cents,
          outstandingCents,
          clues: input.includeClues
            ? {
                overdueInstallments,
                overdueDays,
                overdueCents: overdueInstallments.reduce((sum, i) => sum + i.outstandingCents, 0),
                receiptDate,
                deliveredUnpaidDays,
                planOverdue: overdueDays >= (input.planOverdueDays ?? 1),
                deliveredUnpaid: deliveredUnpaidDays > (input.deliveredUnpaidDays ?? 60),
              }
            : null,
        };
      }),
      buyerExposure,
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
        const receivableTarget = contractReceivableTargetCents(row);
        const receivedPct =
          receivableTarget > 0
            ? Math.min(100, Math.round((receivedCents * 100) / receivableTarget))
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

    const allocation = businessNumberAllocation(this.db, {
      type: 'contract',
      nowUtcIso: input.now,
    });
    const amountCents = input.amountCents ?? 0;
    const actualAmountCents = input.actualAmountCents ?? amountCents;
    const insert = this.db
      .prepare(
        `INSERT INTO contract (
           contract_no, title, amount_cents, actual_amount_cents, owner_account_id, payment_terms,
           delivery_requirement, acceptance_requirement, created_by_account_id,
           created_at, updated_at
         ) SELECT ${allocation.numberSql}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`,
      )
      .bind(
        ...allocation.numberParams,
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
      );
    const operationId = crypto.randomUUID();
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'contract.create',
      entityType: 'contract',
      entityId: { sql: 'c.id', params: [] },
      after: contractStoredSnapshot(),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { operationId },
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN contract c ON c.id = last_insert_rowid()',
        params: [],
      },
    });
    const statements = [allocation.claim, insert, this.db.prepare(audit.sql).bind(...audit.params)];
    for (const opportunityId of uniqueOppIds) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO contract_opportunity (contract_id, opportunity_id, created_at, created_by_account_id)
        SELECT entity_id, ?, ?, ? FROM audit_log WHERE request_id = ? AND action = 'contract.create' AND json_extract(after_json, '$._audit.operationId') = ?`,
          )
          .bind(opportunityId, input.now, input.actor.id, input.requestId, operationId),
      );
    }
    statements.push(
      this.childAudit(
        input,
        operationId,
        'contract_opportunity',
        'create',
        "r.contract_id=(SELECT entity_id FROM audit_log WHERE request_id=? AND action='contract.create' AND json_extract(after_json,'$._audit.operationId')=?)",
        [input.requestId, operationId],
      ),
    );
    let results: D1Result[];
    try {
      results = await runGuardedBatch(this.db, statements);
    } catch (error) {
      if (
        isGuardedAuditFailure(error) ||
        (error instanceof AppError && error.code === 'STALE_WRITE')
      ) {
        if (await isBusinessNumberExhausted(this.db, { type: 'contract', nowUtcIso: input.now })) {
          throw new AppError(
            'BUSINESS_NUMBER_EXHAUSTED',
            '当日编号已达上限（999），请次日再试或联系管理员',
          );
        }
      }
      throw error;
    }
    const id = Number(results[1]!.meta.last_row_id);
    return this.get(id);
  }

  private guardedContractAudit(
    input: ServiceBase & {
      action: string;
      entityId: number;
      rowVersion: number;
      operationId?: string;
      reason?: string;
      requireCondition?: { sql: string; params: unknown[] };
    },
  ) {
    return guardedAuditStatement({
      accountId: input.actor.id,
      action: input.action,
      entityType: 'contract',
      entityId: input.entityId,
      metadata: { operationId: input.operationId },
      reason: input.reason,
      before: contractStoredSnapshot(),
      after: contractStoredSnapshot({
        updatedAt: { sql: '?', params: [input.now] },
        rowVersion: { sql: 'c.row_version+1' },
      }),
      requireCondition: {
        sql: `c.archived_at IS NULL ${input.requireCondition ? `AND (${input.requireCondition.sql})` : ''}`,
        params: input.requireCondition?.params ?? [],
      },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN contract c ON c.id=?',
        params: [input.entityId],
      },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'contract', id: input.entityId, expectedRowVersion: input.rowVersion }],
    });
  }

  private childAudit(
    input: ServiceBase,
    operationId: string,
    table: Parameters<typeof contractChildAudit>[3],
    action: Parameters<typeof contractChildAudit>[4],
    where: string,
    params: unknown[],
    overrides: Parameters<typeof contractChildAudit>[7] = {},
  ) {
    return contractChildAudit(
      this.db,
      {
        accountId: input.actor.id,
        requestId: input.requestId,
        ipHash: input.ipHash,
        createdAt: input.now,
      },
      operationId,
      table,
      action,
      where,
      params,
      overrides,
    );
  }

  private opportunityLinkStatements(
    input: ServiceBase,
    contractId: number,
    opportunityIds: number[],
    operationId: string,
  ): D1PreparedStatement[] {
    const statements = [
      this.childAudit(input, operationId, 'contract_opportunity', 'remove', 'r.contract_id=?', [
        contractId,
      ]),
      this.db.prepare('DELETE FROM contract_opportunity WHERE contract_id=?').bind(contractId),
    ];
    for (const opportunityId of [...new Set(opportunityIds)]) {
      statements.push(
        this.db
          .prepare(
            'INSERT INTO contract_opportunity(contract_id,opportunity_id,created_at,created_by_account_id) VALUES(?,?,?,?)',
          )
          .bind(contractId, opportunityId, input.now, input.actor.id),
        this.childAudit(
          input,
          operationId,
          'contract_opportunity',
          'create',
          'r.contract_id=? AND r.opportunity_id=?',
          [contractId, opportunityId],
        ),
      );
    }
    return statements;
  }

  async patch(
    input: ServiceBase & {
      id: number;
      title?: string;
      invoiceDate?: string | null;
      invoiceType?: ContractInvoiceType | null;
      invoiceNumber?: string | null;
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

    const statement = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'contract.update',
      entityType: 'contract',
      entityId: current.id,
      before: toPublicContract(current),
      after: contractStoredSnapshot(),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN contract c ON c.id = ?',
        params: [input.id],
      },
    });
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `UPDATE contract SET title = ?, owner_account_id = ?, payment_terms = ?,
             delivery_requirement = ?, acceptance_requirement = ?, completion_note = ?,
             invoice_date = ?, invoice_type = ?, invoice_number = ?,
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
          input.invoiceDate === undefined ? current.invoice_date : input.invoiceDate,
          input.invoiceType === undefined ? current.invoice_type : input.invoiceType,
          input.invoiceNumber === undefined
            ? current.invoice_number
            : input.invoiceNumber?.trim() || null,
          nextAmountCents,
          nextActualAmountCents,
          input.now,
          input.id,
          input.rowVersion,
        ),
      this.db.prepare(statement.sql).bind(...statement.params),
    ];
    await runGuardedBatch(this.db, statements);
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
    });
    const statements: D1PreparedStatement[] = [
      this.db.prepare(audit.sql).bind(...audit.params),
      ...this.opportunityLinkStatements(input, current.id, uniqueIds, audit.operationId),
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
    const operationId = crypto.randomUUID();
    const statements: D1PreparedStatement[] = [
      this.childAudit(input, operationId, 'contract_party', 'remove', 'r.contract_id=?', [
        current.id,
      ]),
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
      statements.push(
        this.childAudit(
          input,
          operationId,
          'contract_party',
          'create',
          'r.id=last_insert_rowid() AND changes()=1',
          [],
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
      operationId,
      action: 'contract.parties',
      entityId: current.id,
      requireCondition: {
        sql: `NOT EXISTS(SELECT 1 FROM json_each(?) requested WHERE NOT EXISTS(SELECT 1 FROM organization_unit WHERE id=json_extract(requested.value,'$.organizationUnitId')))`,
        params: [JSON.stringify(input.parties)],
      },
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    await runGuardedBatch(this.db, statements);
    return this.get(input.id);
  }

  /**
   * 合同明细只能挂「启用且已配置库存管理方式」的产品；
   * 否则该行无法锁定现货、参与分配与发货，签署后又不能改明细。
   */
  private async assertLinkableProduct(productId: number, lineLabel: string): Promise<void> {
    const product = await this.db
      .prepare('SELECT is_active, inventory_mode FROM product WHERE id = ?')
      .bind(productId)
      .first<{ is_active: number; inventory_mode: string | null }>();
    if (!product || product.is_active !== 1) {
      throw new AppError(
        'VALIDATION_ERROR',
        `${lineLabel} 所选产品不存在或已停用，请从产品目录重新选择`,
        { productId: String(productId) },
      );
    }
    if (!product.inventory_mode) {
      throw new AppError(
        'PRODUCT_SUPPLY_UNCONFIGURED',
        `${lineLabel} 的产品还没配置库存管理方式（序列号 / 数量批次 / 非库存品），请先在产品库补上再选。`,
        { productId: String(productId) },
      );
    }
  }

  /** Draft-only replacement of line items with row-level math validation.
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
        productId: number;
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
    const normalizedItems: Array<{
      seqNo: number;
      productId: number;
      brandSnapshot: string;
      modelSnapshot: string;
      description: string;
      quantity: number;
      unitPriceCents: number;
      amountCents: number;
      warrantyMonths: number;
      warrantyStartRule: string;
      specifiedWarrantyStartDate: string | null;
    }> = [];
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
      if (!Number.isInteger(item.productId) || item.productId <= 0) {
        throw new AppError('VALIDATION_ERROR', `第 ${item.seqNo} 行必须从产品目录选择产品`, {
          items: String(item.seqNo),
        });
      }
      await this.assertLinkableProduct(item.productId, `第 ${item.seqNo} 行`);
      const quantity = item.quantity ?? 1;
      const unitPriceCents = item.unitPriceCents ?? 0;
      const warrantyStartRule = item.warrantyStartRule ?? 'installation';
      normalizedItems.push({
        seqNo: item.seqNo,
        productId: item.productId,
        brandSnapshot: defaultText(item.brandSnapshot, '—'),
        modelSnapshot: defaultText(item.modelSnapshot, '—'),
        description: defaultText(item.description, '—'),
        quantity,
        unitPriceCents,
        amountCents: quantity * unitPriceCents,
        warrantyMonths: item.warrantyMonths ?? 0,
        warrantyStartRule,
        specifiedWarrantyStartDate:
          warrantyStartRule === 'specified' ? item.specifiedWarrantyStartDate! : null,
      });
    }
    const previousItems = await this.repo().items(current.id);
    const previousBySeq = new Map(previousItems.map((item) => [item.seq_no, item]));
    const unchanged =
      previousItems.length === normalizedItems.length &&
      normalizedItems.every((item) => {
        const previous = previousBySeq.get(item.seqNo);
        return (
          previous?.product_id === item.productId &&
          previous.brand_snapshot === item.brandSnapshot &&
          previous.model_snapshot === item.modelSnapshot &&
          previous.description === item.description &&
          previous.quantity === item.quantity &&
          previous.unit_price_cents === item.unitPriceCents &&
          previous.amount_cents === item.amountCents &&
          previous.warranty_months === item.warrantyMonths &&
          previous.warranty_start_rule === item.warrantyStartRule &&
          previous.specified_warranty_start_date === item.specifiedWarrantyStartDate
        );
      });
    if (unchanged) return this.get(input.id);

    const removedItems = previousItems.filter((item) => !seenSeq.has(item.seq_no));
    for (const item of removedItems) {
      const referenced = await this.db
        .prepare(
          `SELECT
        EXISTS(SELECT 1 FROM asset WHERE contract_item_id=?) OR
        EXISTS(SELECT 1 FROM supply_allocation WHERE contract_item_id=?) OR
        EXISTS(SELECT 1 FROM delivery_item WHERE contract_item_id=?) AS found`,
        )
        .bind(item.id, item.id, item.id)
        .first<{ found: number }>();
      if (referenced?.found) {
        throw new AppError(
          'VALIDATION_ERROR',
          `第 ${item.seq_no} 行已有设备、库存分配或发货历史，不能删除。请保留该行并修改内容。`,
        );
      }
    }

    const operationId = crypto.randomUUID();
    const statements: D1PreparedStatement[] = [
      ...releaseStockStatements(
        this.db,
        current.id,
        input.now,
        {
          accountId: input.actor.id,
          requestId: input.requestId,
          ipHash: input.ipHash,
          causedByOperationId: operationId,
        },
        true,
      ),
    ];
    for (const item of removedItems) {
      statements.push(
        this.childAudit(input, operationId, 'contract_item', 'remove', 'r.id=?', [item.id]),
        this.db
          .prepare('DELETE FROM contract_item WHERE id=? AND contract_id=?')
          .bind(item.id, current.id),
      );
    }
    for (const item of normalizedItems) {
      const previous = previousBySeq.get(item.seqNo);
      if (previous) {
        const fields = {
          productId: item.productId,
          brandSnapshot: item.brandSnapshot,
          modelSnapshot: item.modelSnapshot,
          description: item.description,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          amountCents: item.amountCents,
          warrantyMonths: item.warrantyMonths,
          warrantyStartRule: item.warrantyStartRule,
          specifiedWarrantyStartDate: item.specifiedWarrantyStartDate,
          updatedAt: input.now,
        };
        statements.push(
          this.childAudit(
            input,
            operationId,
            'contract_item',
            'update',
            'r.id=?',
            [previous.id],
            Object.fromEntries(
              Object.entries(fields).map(([key, value]) => [key, { sql: '?', params: [value] }]),
            ),
          ),
          this.db
            .prepare(
              `UPDATE contract_item SET product_id=?, brand_snapshot=?, model_snapshot=?,
            description=?, quantity=?, unit_price_cents=?, amount_cents=?, warranty_months=?,
            warranty_start_rule=?, specified_warranty_start_date=?, updated_at=? WHERE id=? AND contract_id=?`,
            )
            .bind(...Object.values(fields), previous.id, current.id),
        );
        continue;
      }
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
            item.productId,
            item.brandSnapshot,
            item.modelSnapshot,
            item.description,
            item.quantity,
            item.unitPriceCents,
            item.amountCents,
            item.warrantyMonths,
            item.warrantyStartRule,
            item.specifiedWarrantyStartDate,
            input.now,
            input.now,
          ),
      );
      statements.push(
        this.childAudit(
          input,
          operationId,
          'contract_item',
          'create',
          'r.id=last_insert_rowid() AND changes()=1',
          [],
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
      operationId,
      action: 'contract.items',
      entityId: current.id,
      requireCondition: {
        sql: `NOT EXISTS(SELECT 1 FROM json_each(?) requested WHERE NOT EXISTS(SELECT 1 FROM product WHERE id=json_extract(requested.value,'$.productId') AND is_active=1 AND inventory_mode IS NOT NULL))`,
        params: [JSON.stringify(input.items)],
      },
    });
    statements.unshift(this.db.prepare(audit.sql).bind(...audit.params));
    const targets = [];
    for (const item of normalizedItems) {
      const product = await this.db
        .prepare('SELECT inventory_mode FROM product WHERE id=?')
        .bind(item.productId)
        .first<{ inventory_mode: string }>();
      if (product!.inventory_mode === 'batch')
        targets.push({
          seqNo: item.seqNo,
          productId: item.productId,
          remainingQuantity: item.quantity,
          activeLockedQuantity: 0,
        });
    }
    const locks = await stockLockStatements(
      this.db,
      current.id,
      targets,
      previousItems.map((item) => item.id),
      [],
      input.now,
      {
        accountId: input.actor.id,
        requestId: input.requestId,
        ipHash: input.ipHash,
        causedByOperationId: operationId,
      },
    );
    statements.push(...locks.statements);
    await runGuardedBatch(this.db, statements);
    return this.get(input.id);
  }

  /**
   * 已签署合同不允许再改明细（金额、数量、快照都是签署时的约定），
   * 但手打型号的历史明细需要补上产品关联才能锁库存、分配与发货。
   * 这里只写 product_id，其余字段一律不动。
   */
  async linkItemProduct(
    input: ServiceBase & {
      id: number;
      itemId: number;
      productId: number;
      rowVersion: number;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (!['signed', 'performing'].includes(current.status)) {
      throw new AppError(
        'CONTRACT_STATUS_TRANSITION_INVALID',
        `只有已签署或执行中的合同才能补挂产品。当前是「${labelOf(CONTRACT_STATUS_LABELS, current.status)}」。`,
      );
    }
    const item = await this.db
      .prepare('SELECT id, seq_no, product_id FROM contract_item WHERE id = ? AND contract_id = ?')
      .bind(input.itemId, current.id)
      .first<{ id: number; seq_no: number; product_id: number | null }>();
    if (!item) {
      throw new AppError('NOT_FOUND', '找不到这条产品明细，请刷新合同后再试。');
    }
    if (item.product_id !== null) {
      throw new AppError(
        'CONTRACT_ITEM_ALREADY_LINKED',
        `第 ${item.seq_no} 行已经挂了产品，不能重复补挂。`,
      );
    }
    await this.assertLinkableProduct(input.productId, `第 ${item.seq_no} 行`);

    const audit = this.guardedContractAudit({
      ...input,
      action: 'contract.item.link_product',
      entityId: current.id,
      requireCondition: {
        sql: 'EXISTS(SELECT 1 FROM contract_item WHERE id=? AND contract_id=? AND product_id IS NULL) AND EXISTS(SELECT 1 FROM product WHERE id=? AND is_active=1 AND inventory_mode IS NOT NULL)',
        params: [item.id, current.id, input.productId],
      },
    });
    const statements: D1PreparedStatement[] = [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.childAudit(
        input,
        audit.operationId,
        'contract_item',
        'update',
        'r.id=? AND r.contract_id=?',
        [item.id, current.id],
        {
          productId: { sql: '?', params: [input.productId] },
          updatedAt: { sql: '?', params: [input.now] },
        },
      ),
      this.db
        .prepare(
          `UPDATE contract_item SET product_id = ?, updated_at = ?
           WHERE id = ? AND contract_id = ? AND product_id IS NULL`,
        )
        .bind(input.productId, input.now, item.id, current.id),
      this.db
        .prepare(
          `UPDATE contract SET updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND archived_at IS NULL`,
        )
        .bind(input.now, current.id, input.rowVersion),
    ];
    const targets = await contractStockTargets(this.db, current.id);
    const product = await this.db
      .prepare('SELECT inventory_mode FROM product WHERE id=?')
      .bind(input.productId)
      .first<{ inventory_mode: string }>();
    if (product!.inventory_mode === 'batch') {
      const demand = await this.db
        .prepare(
          `SELECT ci.seq_no,(${CONTRACT_ITEM_REMAINING_QTY_SQL}) AS remaining,COALESCE((SELECT SUM(allocated_quantity) FROM supply_allocation WHERE contract_item_id=ci.id AND status='active'),0) AS locked FROM contract_item ci WHERE ci.id=?`,
        )
        .bind(item.id)
        .first<{ seq_no: number; remaining: number; locked: number }>();
      targets.push({
        seqNo: demand!.seq_no,
        productId: input.productId,
        remainingQuantity: demand!.remaining,
        activeLockedQuantity: demand!.locked,
      });
      targets.sort((a, b) => a.seqNo - b.seqNo);
    }
    const locks = await stockLockStatements(this.db, current.id, targets, [], [], input.now, {
      accountId: input.actor.id,
      requestId: input.requestId,
      ipHash: input.ipHash,
      causedByOperationId: audit.operationId,
    });
    statements.push(...locks.statements);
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
    });
    const specified = input.warrantyStart !== null;
    const assetCondition =
      "a.archived_at IS NULL AND a.lifecycle_status!='retired' AND a.contract_item_id IN(SELECT id FROM contract_item WHERE contract_id=?)";
    const warrantyDate =
      'CASE WHEN ? IS NULL THEN COALESCE(a.install_date,a.delivery_date) ELSE ? END';
    const assetAudit = auditStatement({
      accountId: input.actor.id,
      action: 'asset.warranty.update',
      entityType: 'asset',
      entityId: { sql: 'a.id', params: [] },
      before: assetStoredSnapshot(),
      after: assetStoredSnapshot({
        warrantyStartDate: {
          sql: warrantyDate,
          params: [input.warrantyStart, input.warrantyStart],
        },
        warrantyUntil: { sql: warrantyDate, params: [input.warrantyStart, input.warrantyEnd] },
        updatedAt: { sql: '?', params: [input.now] },
        rowVersion: { sql: 'a.row_version+1' },
      }),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { causedByOperationId: audit.operationId },
      rowSource: { sql: `FROM asset a WHERE ${assetCondition}`, params: [current.id] },
    });
    const statements: D1PreparedStatement[] = [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.childAudit(
        input,
        audit.operationId,
        'contract_item',
        'update',
        'r.contract_id=?',
        [current.id],
        {
          warrantyMonths: { sql: '?', params: [warrantyMonths] },
          warrantyStartRule: { sql: '?', params: [specified ? 'specified' : 'installation'] },
          specifiedWarrantyStartDate: { sql: '?', params: [input.warrantyStart] },
          updatedAt: { sql: '?', params: [input.now] },
        },
      ),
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
      this.db.prepare(assetAudit.sql).bind(...assetAudit.params),
      this.db
        .prepare(
          `UPDATE asset AS a
           SET warranty_start_date = ${warrantyDate},
               warranty_until = ${warrantyDate},
               updated_at = ?, row_version = row_version + 1
           WHERE ${assetCondition}`,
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

  async updateItemDeliveryDate(
    input: ServiceBase & {
      id: number;
      itemId: number;
      requiredDeliveryDate: string | null;
      reason: string;
      rowVersion: number;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (!['draft', 'signed', 'performing'].includes(current.status)) {
      throw new AppError(
        'CONTRACT_TERMINAL_EDIT_FORBIDDEN',
        '已完成或已作废的合同不能修改交货日期。',
      );
    }
    const item = (await this.repo().items(current.id)).find((line) => line.id === input.itemId);
    if (!item) throw new AppError('NOT_FOUND', '该产品明细不属于这份合同。');
    if (item.required_delivery_date === input.requiredDeliveryDate) return this.get(current.id);
    const audit = this.guardedContractAudit({
      ...input,
      action: 'contract.delivery_date.update',
      entityId: current.id,
      requireCondition: {
        sql: "c.status IN ('draft','signed','performing') AND EXISTS(SELECT 1 FROM contract_item WHERE id=? AND contract_id=c.id AND required_delivery_date IS ?)",
        params: [item.id, item.required_delivery_date],
      },
    });
    await runGuardedBatch(this.db, [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.childAudit(
        input,
        audit.operationId,
        'contract_item',
        'update',
        'r.id=? AND r.contract_id=?',
        [item.id, current.id],
        {
          requiredDeliveryDate: { sql: '?', params: [input.requiredDeliveryDate] },
          updatedAt: { sql: '?', params: [input.now] },
        },
      ),
      this.db
        .prepare(
          'UPDATE contract_item SET required_delivery_date=?,updated_at=? WHERE id=? AND contract_id=?',
        )
        .bind(input.requiredDeliveryDate, input.now, item.id, current.id),
      this.db
        .prepare(
          'UPDATE contract SET updated_at=?,row_version=row_version+1 WHERE id=? AND row_version=? AND archived_at IS NULL',
        )
        .bind(input.now, current.id, input.rowVersion),
    ]);
    return this.get(current.id);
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
         WHERE ci.contract_id = ?
           AND p.creates_customer_asset = 1
           AND (p.inventory_mode = 'serial' OR p.inventory_mode IS NULL)`,
      )
      .bind(current.id)
      .all<{ id: number }>();
    const endUser = await this.db
      .prepare(
        "SELECT organization_unit_id FROM contract_party WHERE contract_id=? AND role='end_user' LIMIT 1",
      )
      .bind(current.id)
      .first<{ organization_unit_id: number }>();
    if (assetGeneratingItems.results.length > 0 && !endUser)
      throw new AppError(
        'CONTRACT_SIGN_INCOMPLETE',
        '合同包含需要生成设备台账的产品，签署前需要指定最终用户',
      );

    const markWon = input.markLinkedOpportunitiesWon !== false;
    const operationId = crypto.randomUUID();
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
        `未取消回款计划合计 ${formatYuan(activePlanTotal)}，合同金额 ${formatYuan(receivableTarget)}，两边必须一致。请先调整回款计划再签署。`,
      );
    }

    const statements: D1PreparedStatement[] = [];
    if (activePlanCount === 0) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO payment_installment (contract_id, seq_no, name, due_date, amount_cents, created_at, updated_at)
             SELECT ?,COALESCE((SELECT MAX(seq_no) FROM payment_installment WHERE contract_id=?),0)+1,'合同到款',?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM payment_installment WHERE contract_id=? AND cancelled_at IS NULL)`,
          )
          .bind(
            current.id,
            current.id,
            input.signDate,
            receivableTarget,
            input.now,
            input.now,
            current.id,
          ),
      );
      statements.push(
        this.childAudit(
          input,
          operationId,
          'payment_installment',
          'create',
          'r.id=last_insert_rowid() AND changes()=1',
          [],
        ),
      );
    }
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: markWon ? 'contract.sign_with_win' : 'contract.sign',
      entityType: 'contract',
      entityId: current.id,
      before: toPublicContract(current),
      after: contractStoredSnapshot(),
      metadata: { operationId },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: {
        sql: `changes()=1 AND (SELECT COALESCE(SUM(amount_cents),0) FROM payment_installment WHERE contract_id=? AND cancelled_at IS NULL)=(SELECT ${CONTRACT_RECEIVABLE_TARGET_SQL} FROM contract c WHERE c.id=?) AND (NOT EXISTS(SELECT 1 FROM contract_item WHERE contract_id=?) OR (SELECT SUM(amount_cents) FROM contract_item WHERE contract_id=?)=(SELECT amount_cents FROM contract WHERE id=?)) AND (SELECT json_group_array(id) FROM (SELECT ci.id FROM contract_item ci JOIN product p ON p.id=ci.product_id WHERE ci.contract_id=? AND p.creates_customer_asset=1 AND (p.inventory_mode='serial' OR p.inventory_mode IS NULL) ORDER BY ci.id))=?`,
        params: [
          current.id,
          current.id,
          current.id,
          current.id,
          current.id,
          current.id,
          JSON.stringify(assetGeneratingItems.results.map((row) => row.id).sort((a, b) => a - b)),
        ],
      },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN contract c ON c.id=?',
        params: [current.id],
      },
    });
    statements.push(
      this.db
        .prepare(
          `UPDATE contract SET status = 'signed', sign_date = ?, effective_date = COALESCE(?, effective_date),
             updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND status = 'draft' AND archived_at IS NULL`,
        )
        .bind(input.signDate, input.effectiveDate ?? null, input.now, current.id, input.rowVersion),
    );
    statements.push(this.db.prepare(audit.sql).bind(...audit.params));
    if (markWon) {
      const condition =
        "o.id IN(SELECT opportunity_id FROM contract_opportunity WHERE contract_id=?) AND o.status IN ('open','on_hold') AND o.archived_at IS NULL";
      const won = auditStatement({
        accountId: input.actor.id,
        action: 'opportunity.win',
        entityType: 'opportunity',
        entityId: { sql: 'o.id', params: [] },
        before: opportunityStoredSnapshot(),
        after: opportunityStoredSnapshot({
          status: { sql: "'won'" },
          wonDate: { sql: '?', params: [input.signDate] },
          lostDate: { sql: 'NULL' },
          lostReason: { sql: 'NULL' },
          holdReason: { sql: 'NULL' },
          resumeDate: { sql: 'NULL' },
          currentBlocker: { sql: '?', params: [TRACKING_STATUS_PRESETS[3]] },
          lastMeaningfulActivityAt: { sql: '?', params: [input.now] },
          updatedAt: { sql: '?', params: [input.now] },
          rowVersion: { sql: 'o.row_version+1' },
        }),
        requestId: input.requestId,
        ipHash: input.ipHash,
        createdAt: input.now,
        metadata: { causedByOperationId: operationId },
        rowSource: { sql: `FROM opportunity o WHERE ${condition}`, params: [current.id] },
      });
      statements.push(
        this.db.prepare(won.sql).bind(...won.params),
        this.db
          .prepare(
            `UPDATE opportunity AS o SET status='won',won_date=?,lost_date=NULL,lost_reason=NULL,hold_reason=NULL,resume_date=NULL,current_blocker=?,last_meaningful_activity_at=?,updated_at=?,row_version=row_version+1 WHERE ${condition}`,
          )
          .bind(input.signDate, TRACKING_STATUS_PRESETS[3], input.now, input.now, current.id),
      );
    }
    const generatingIds = new Set(assetGeneratingItems.results.map((row) => row.id));
    const assetRepo = new AssetRepository(this.db);
    const assetService = new AssetService(this.db);
    for (const item of items) {
      if (!generatingIds.has(item.id)) continue;
      const remaining = item.quantity - (await assetRepo.generatedQuantityForItem(item.id));
      if (remaining <= 0) continue;
      const generation = assetService.contractGenerationStatements(
        {
          ...input,
          contractItemId: item.id,
          quantity: remaining,
          mode: 'per_unit',
          confirmEndUserOrganizationId: endUser!.organization_unit_id,
          causedByOperationId: operationId,
        },
        item,
        { ...current, row_version: input.rowVersion + 1, status: 'signed' },
      );
      statements.push(...generation.statements);
    }
    const locks = await stockLockStatements(
      this.db,
      current.id,
      await contractStockTargets(this.db, current.id),
      [],
      [],
      input.now,
      {
        accountId: input.actor.id,
        requestId: input.requestId,
        ipHash: input.ipHash,
        causedByOperationId: operationId,
      },
    );
    statements.push(...locks.statements);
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
    return this.get(input.id);
  }

  async startPerformance(input: ServiceBase & { id: number; rowVersion: number }) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (current.status !== 'signed') {
      throw new AppError(
        'CONTRACT_STATUS_TRANSITION_INVALID',
        '只有已签署的合同才能开始执行。请先签署。',
      );
    }
    const update = this.db
      .prepare(
        `UPDATE contract SET status = 'performing', updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND status = 'signed'`,
      )
      .bind(input.now, input.id, input.rowVersion);
    const statement = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'contract.start_performance',
      entityType: 'contract',
      entityId: current.id,
      before: toPublicContract(current),
      after: contractStoredSnapshot(),
      reason: null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN contract c ON c.id = ?',
        params: [input.id],
      },
    });
    await runGuardedBatch(this.db, [
      update,
      this.db.prepare(statement.sql).bind(...statement.params),
    ]);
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
          '到款还没达到合同金额，不能完成。管理员可填写原因后提前完成。',
        );
      }
    }
    const update = this.db
      .prepare(
        `UPDATE contract AS c SET status = 'completed', completion_note = COALESCE(?, completion_note),
      updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ? AND status = 'performing' AND archived_at IS NULL
      AND (${EFFECTIVE_CONTRACT_RECEIVED_SQL} >= ${CONTRACT_RECEIVABLE_TARGET_SQL}) = ?`,
      )
      .bind(note, input.now, input.id, input.rowVersion, settled ? 1 : 0);
    const statement = guardedAuditStatement({
      accountId: input.actor.id,
      action: unmet ? 'contract.complete_override' : 'contract.complete',
      entityType: 'contract',
      entityId: current.id,
      before: toPublicContract(current),
      after: contractStoredSnapshot(),
      reason: note,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN contract c ON c.id = ?',
        params: [input.id],
      },
    });
    await runGuardedBatch(
      this.db,
      [update, this.db.prepare(statement.sql).bind(...statement.params)],
      '合同版本或有效到款已变化，请刷新后重新检查完成条件',
    );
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
    const update = this.db
      .prepare(
        `UPDATE contract SET status = 'cancelled', cancelled_reason = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(input.reason.trim(), input.now, input.id, input.rowVersion);
    const statement = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'contract.cancel',
      entityType: 'contract',
      entityId: current.id,
      before: toPublicContract(current),
      after: contractStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN contract c ON c.id = ?',
        params: [input.id],
      },
    });
    await runGuardedBatch(this.db, [
      update,
      this.db.prepare(statement.sql).bind(...statement.params),
      ...releaseStockStatements(this.db, current.id, input.now, {
        accountId: input.actor.id,
        requestId: input.requestId,
        ipHash: input.ipHash,
        causedByOperationId: statement.operationId,
      }),
    ]);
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
    const update = this.db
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
      );
    const statement = guardedAuditStatement({
      accountId: input.actor.id,
      action: input.restore ? 'contract.restore' : 'contract.archive',
      entityType: 'contract',
      entityId: current.id,
      before: toPublicContract(current),
      after: contractStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN contract c ON c.id = ?',
        params: [input.id],
      },
    });
    await runGuardedBatch(this.db, [
      update,
      this.db.prepare(statement.sql).bind(...statement.params),
      ...(input.restore
        ? []
        : releaseStockStatements(this.db, current.id, input.now, {
            accountId: input.actor.id,
            requestId: input.requestId,
            ipHash: input.ipHash,
            causedByOperationId: statement.operationId,
          })),
    ]);
    return this.get(input.id);
  }
}
