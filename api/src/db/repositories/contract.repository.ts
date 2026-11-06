import type { ContractInvoiceType, ContractStatus } from '@ruiding/shared';
import {
  CONTRACT_RECEIVABLE_TARGET_SQL,
  EFFECTIVE_CONTRACT_RECEIVED_SQL,
  EFFECTIVE_RECEIPTS_BY_CONTRACT_SQL,
} from '../../lib/payment-sql';
import {
  CONTRACT_ITEM_REMAINING_QTY_SQL,
  CONTRACT_ITEM_SHIPPED_QTY_SQL,
} from '../../lib/delivery-sql';

export type ContractRow = {
  id: number;
  contract_no: string;
  title: string;
  status: string;
  sign_date: string | null;
  effective_date: string | null;
  invoice_date: string | null;
  invoice_type: ContractInvoiceType | null;
  invoice_number: string | null;
  amount_cents: number;
  actual_amount_cents: number;
  owner_account_id: number;
  payment_terms: string | null;
  delivery_requirement: string | null;
  acceptance_requirement: string | null;
  completion_note: string | null;
  cancelled_reason: string | null;
  created_by_account_id: number;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
};

export type ContractPartyRow = {
  id: number;
  contract_id: number;
  organization_unit_id: number;
  role: string;
  name_snapshot: string;
  address_snapshot: string | null;
  contact_snapshot: string | null;
};

export type ContractItemRow = {
  id: number;
  contract_id: number;
  seq_no: number;
  product_id: number | null;
  brand_snapshot: string;
  model_snapshot: string;
  description: string;
  quantity: number;
  unit_price_cents: number;
  amount_cents: number;
  warranty_months: number;
  warranty_start_rule: string;
  specified_warranty_start_date: string | null;
  required_delivery_date: string | null;
  creates_customer_asset?: number | null;
  inventory_mode?: string | null;
  shipped_quantity?: number;
  remaining_quantity?: number;
  locked_quantity?: number;
};

export type InstallmentRow = {
  id: number;
  contract_id: number;
  seq_no: number;
  name: string;
  due_date: string;
  amount_cents: number;
  condition_text: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
};

export type ContractShipmentRow = {
  id: number;
  delivery_no: string;
  contract_id: number;
  status: string;
  carrier_name: string | null;
  tracking_no: string | null;
  shipped_at: string | null;
  recipient_address: string | null;
  recipient_contact: string | null;
  recipient_phone: string | null;
  remark: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
};

export type ContractCompletionAssetRow = {
  id: number;
  brand: string;
  model: string;
  serial_no: string | null;
};

export type ContractReceivableRow = ContractRow & { received_cents: number };

export type ContractReceivableSummaryRow = {
  contract_count: number;
  paid_contract_count: number;
  partial_contract_count: number;
  outstanding_contract_count: number;
  contract_total_cents: number;
  received_total_cents: number;
};

export type ContractReceivableCollectionPeriodRow = {
  due_cents: number;
  due_count: number;
  received_cents: number;
  received_count: number;
};

const SORT_COLUMNS: Record<string, string> = {
  signDate: '(c.sign_date IS NULL) ASC, c.sign_date DESC',
  createdAt: 'c.created_at DESC',
  amountCents: 'c.amount_cents DESC',
  title: 'c.title DESC',
  statusProgress: `CASE c.status
    WHEN 'draft' THEN 0 WHEN 'signed' THEN 1 WHEN 'performing' THEN 2
    WHEN 'completed' THEN 3 WHEN 'cancelled' THEN 4 ELSE 5 END ASC,
    COALESCE(c.sign_date, substr(c.created_at, 1, 10)) DESC`,
};

export function contractSortColumn(sortKey: string | undefined): string {
  return SORT_COLUMNS[sortKey ?? ''] ?? SORT_COLUMNS.signDate!;
}

export class ContractRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<ContractRow | null> {
    return this.db.prepare('SELECT * FROM contract WHERE id = ?').bind(id).first<ContractRow>();
  }

  findByNo(contractNo: string): Promise<ContractRow | null> {
    return this.db
      .prepare('SELECT * FROM contract WHERE contract_no = ?')
      .bind(contractNo)
      .first<ContractRow>();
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
    shipmentCutoff?: string;
    archived?: boolean;
    includeBuyer?: boolean;
    sortColumn: string;
    page: number;
    pageSize: number;
  }): Promise<{ rows: ContractRow[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (!input.archived) where.push('c.archived_at IS NULL');
    if (input.q) {
      where.push(
        `(c.title LIKE ? ESCAPE '\\' OR c.contract_no LIKE ? ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM contract_party qp
            WHERE qp.contract_id = c.id
              AND (? = 1 OR qp.role <> 'buyer')
              AND qp.name_snapshot LIKE ? ESCAPE '\\'
          ))`,
      );
      const like = `%${input.q}%`;
      params.push(like, like, input.includeBuyer ? 1 : 0, like);
    }
    if (input.organizationUnitId) {
      where.push(
        `EXISTS (SELECT 1 FROM contract_party p
          WHERE p.contract_id = c.id AND p.organization_unit_id = ?
            AND (? = 1 OR p.role <> 'buyer'))`,
      );
      params.push(input.organizationUnitId, input.includeBuyer ? 1 : 0);
    }
    if (input.opportunityId) {
      where.push(
        'EXISTS (SELECT 1 FROM contract_opportunity co WHERE co.contract_id = c.id AND co.opportunity_id = ?)',
      );
      params.push(input.opportunityId);
    }
    if (input.endUserOrganizationId) {
      where.push(
        `EXISTS (SELECT 1 FROM contract_party p WHERE p.contract_id = c.id AND p.organization_unit_id = ? AND p.role = 'end_user')`,
      );
      params.push(input.endUserOrganizationId);
    }
    if (input.ownerAccountId) {
      where.push('c.owner_account_id = ?');
      params.push(input.ownerAccountId);
    }
    if (input.status) {
      where.push('c.status = ?');
      params.push(input.status);
    }
    if (input.signDateFrom) {
      where.push('c.sign_date >= ?');
      params.push(input.signDateFrom);
    }
    if (input.signDateTo) {
      where.push('c.sign_date <= ?');
      params.push(input.signDateTo);
    }
    if (input.hasOverdue && input.shipmentCutoff) {
      // 回款逾期口径：最近一次发货满 90 天，且累计有效到款仍不足合同金额。
      where.push(
        `c.status IN ('signed', 'performing', 'completed')
         AND EXISTS (SELECT 1 FROM payment_installment oi WHERE oi.contract_id = c.id AND oi.cancelled_at IS NULL)
          AND (SELECT MAX(d.shipped_date) FROM delivery_order d
               WHERE d.contract_id = c.id AND d.archived_at IS NULL
                 AND d.shipped_date IS NOT NULL AND d.status IN ('shipped', 'delivered')) <= ?
          AND ${CONTRACT_RECEIVABLE_TARGET_SQL} > ${EFFECTIVE_CONTRACT_RECEIVED_SQL}`,
      );
      params.push(input.shipmentCutoff);
    }
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM contract c ${whereClause}`)
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT c.* FROM contract c ${whereClause}
         ORDER BY ${input.sortColumn}, c.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<ContractRow>();
    return {
      total: countRow?.count ?? 0,
      rows: rows.results,
    };
  }

  opportunityIds(contractId: number): Promise<number[]> {
    return this.db
      .prepare(
        'SELECT opportunity_id FROM contract_opportunity WHERE contract_id = ? ORDER BY opportunity_id',
      )
      .bind(contractId)
      .all<{ opportunity_id: number }>()
      .then((result) => result.results.map((row) => row.opportunity_id));
  }

  parties(contractId: number): Promise<ContractPartyRow[]> {
    return this.db
      .prepare('SELECT * FROM contract_party WHERE contract_id = ? ORDER BY role, id')
      .bind(contractId)
      .all()
      .then((result) => result.results as never);
  }

  items(contractId: number): Promise<ContractItemRow[]> {
    return this.db
      .prepare(
        `SELECT ci.*,
                COALESCE(p.creates_customer_asset, 0) AS creates_customer_asset,
                p.inventory_mode,
                ${CONTRACT_ITEM_SHIPPED_QTY_SQL} AS shipped_quantity,
                ${CONTRACT_ITEM_REMAINING_QTY_SQL} AS remaining_quantity,
                COALESCE((
                  SELECT SUM(sa.allocated_quantity)
                  FROM supply_allocation sa
                  WHERE sa.contract_item_id = ci.id AND sa.status = 'active'
                ), 0) AS locked_quantity
         FROM contract_item ci
         LEFT JOIN product p ON p.id = ci.product_id
         WHERE ci.contract_id = ?
         ORDER BY ci.seq_no`,
      )
      .bind(contractId)
      .all()
      .then((result) => result.results as never);
  }

  installments(contractId: number): Promise<InstallmentRow[]> {
    return this.db
      .prepare('SELECT * FROM payment_installment WHERE contract_id = ? ORDER BY seq_no')
      .bind(contractId)
      .all()
      .then((result) => result.results as never);
  }

  shipments(contractId: number): Promise<ContractShipmentRow[]> {
    return this.db
      .prepare(
        `SELECT
           id,
           delivery_no,
           contract_id,
           status,
           carrier_name,
           tracking_no,
           shipped_date AS shipped_at,
           shipping_address AS recipient_address,
           recipient_name AS recipient_contact,
           recipient_phone,
           remark,
           row_version,
           created_at,
           updated_at,
           archived_at,
           archived_by_account_id
         FROM delivery_order
         WHERE contract_id = ? AND archived_at IS NULL
         ORDER BY (shipped_at IS NULL) ASC, shipped_at DESC, id DESC`,
      )
      .bind(contractId)
      .all()
      .then((result) => result.results as never);
  }

  /** Active assets generated from this contract's product lines, for completion checks. */
  completionAssets(contractId: number): Promise<ContractCompletionAssetRow[]> {
    return this.db
      .prepare(
        `SELECT a.id, a.brand, a.model, a.serial_no
         FROM asset a
         JOIN contract_item ci ON ci.id = a.contract_item_id
         WHERE ci.contract_id = ? AND a.archived_at IS NULL
         ORDER BY ci.seq_no, a.id`,
      )
      .bind(contractId)
      .all<ContractCompletionAssetRow>()
      .then((result) => result.results);
  }

  async listReceivables(input: {
    q?: string;
    outstandingOnly?: boolean;
    orderByOutstanding?: boolean;
    includeBuyer?: boolean;
    page: number;
    pageSize: number;
  }): Promise<{ rows: ContractReceivableRow[]; total: number }> {
    const where: string[] = [
      'c.archived_at IS NULL',
      "c.status IN ('signed', 'performing', 'completed')",
    ];
    const params: unknown[] = [];
    if (input.q) {
      where.push(`(c.title LIKE ? ESCAPE '\\' OR c.contract_no LIKE ? ESCAPE '\\'
        OR (? = 1 AND EXISTS (
          SELECT 1 FROM contract_party qp
          WHERE qp.contract_id = c.id AND qp.role = 'buyer'
            AND qp.name_snapshot LIKE ? ESCAPE '\\'
        )))`);
      const like = `%${input.q}%`;
      params.push(like, like, input.includeBuyer ? 1 : 0, like);
    }
    const receivedSubquery = EFFECTIVE_RECEIPTS_BY_CONTRACT_SQL;
    if (input.outstandingOnly) {
      where.push(`${CONTRACT_RECEIVABLE_TARGET_SQL} > COALESCE(rec.received_cents, 0)`);
    }
    const whereClause = `WHERE ${where.join(' AND ')}`;
    const orderBy = input.orderByOutstanding
      ? `(${CONTRACT_RECEIVABLE_TARGET_SQL} - COALESCE(rec.received_cents, 0)) DESC, c.sign_date DESC, c.id DESC`
      : 'c.sign_date DESC, c.id DESC';
    const countRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM contract c
         LEFT JOIN ${receivedSubquery} rec ON rec.contract_id = c.id
         ${whereClause}`,
      )
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT c.*, COALESCE(rec.received_cents, 0) AS received_cents
         FROM contract c
         LEFT JOIN ${receivedSubquery} rec ON rec.contract_id = c.id
         ${whereClause}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<ContractReceivableRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
  }

  /** Aggregate the receivables dashboard without exposing payment facts to the client. */
  async receivableSummary(input: { monthStart: string; monthEndExclusive: string }): Promise<{
    totals: ContractReceivableSummaryRow;
    signedByMonth: Array<{ month: string; signed_cents: number }>;
    receivedBySignedMonth: Array<{ month: string; received_cents: number }>;
    receivedByActualMonth: Array<{ month: string; received_cents: number }>;
  }> {
    const activeContracts = `c.archived_at IS NULL AND c.status IN ('signed', 'performing', 'completed')`;
    const receivedSubquery = EFFECTIVE_RECEIPTS_BY_CONTRACT_SQL;
    const [totalsResult, signedResult, receivedBySignedResult, receivedByActualResult] =
      await Promise.all([
        this.db
          .prepare(
            `SELECT COUNT(*) AS contract_count,
               COALESCE(SUM(CASE WHEN ${CONTRACT_RECEIVABLE_TARGET_SQL} <= COALESCE(rec.received_cents, 0) THEN 1 ELSE 0 END), 0) AS paid_contract_count,
               COALESCE(SUM(CASE WHEN COALESCE(rec.received_cents, 0) > 0 AND ${CONTRACT_RECEIVABLE_TARGET_SQL} > COALESCE(rec.received_cents, 0) THEN 1 ELSE 0 END), 0) AS partial_contract_count,
               COALESCE(SUM(CASE WHEN ${CONTRACT_RECEIVABLE_TARGET_SQL} > COALESCE(rec.received_cents, 0) THEN 1 ELSE 0 END), 0) AS outstanding_contract_count,
               COALESCE(SUM(${CONTRACT_RECEIVABLE_TARGET_SQL}), 0) AS contract_total_cents,
               COALESCE(SUM(COALESCE(rec.received_cents, 0)), 0) AS received_total_cents
             FROM contract c
             LEFT JOIN ${receivedSubquery} rec ON rec.contract_id = c.id
             WHERE ${activeContracts}`,
          )
          .first<ContractReceivableSummaryRow>(),
        this.db
          .prepare(
            `SELECT substr(c.sign_date, 1, 7) AS month, COALESCE(SUM(${CONTRACT_RECEIVABLE_TARGET_SQL}), 0) AS signed_cents
             FROM contract c
             WHERE ${activeContracts} AND c.sign_date >= ? AND c.sign_date < ?
             GROUP BY substr(c.sign_date, 1, 7)`,
          )
          .bind(input.monthStart, input.monthEndExclusive)
          .all<{ month: string; signed_cents: number }>(),
        this.db
          .prepare(
            `SELECT substr(c.sign_date, 1, 7) AS month, COALESCE(SUM(r.amount_cents), 0) AS received_cents
             FROM payment_receipt r
             JOIN payment_installment i ON i.id = r.payment_installment_id
             JOIN contract c ON c.id = i.contract_id
             WHERE ${activeContracts}
               AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
               AND NOT EXISTS (
                 SELECT 1 FROM payment_receipt rev
                 WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
               )
               AND c.sign_date >= ? AND c.sign_date < ?
             GROUP BY substr(c.sign_date, 1, 7)`,
          )
          .bind(input.monthStart, input.monthEndExclusive)
          .all<{ month: string; received_cents: number }>(),
        this.db
          .prepare(
            `SELECT substr(r.received_date, 1, 7) AS month, COALESCE(SUM(r.amount_cents), 0) AS received_cents
             FROM payment_receipt r
             JOIN payment_installment i ON i.id = r.payment_installment_id
             JOIN contract c ON c.id = i.contract_id
             WHERE ${activeContracts}
               AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
               AND NOT EXISTS (
                 SELECT 1 FROM payment_receipt rev
                 WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
               )
               AND r.received_date >= ? AND r.received_date < ?
             GROUP BY substr(r.received_date, 1, 7)`,
          )
          .bind(input.monthStart, input.monthEndExclusive)
          .all<{ month: string; received_cents: number }>(),
      ]);
    return {
      totals: totalsResult ?? {
        contract_count: 0,
        paid_contract_count: 0,
        partial_contract_count: 0,
        outstanding_contract_count: 0,
        contract_total_cents: 0,
        received_total_cents: 0,
      },
      signedByMonth: signedResult.results,
      receivedBySignedMonth: receivedBySignedResult.results,
      receivedByActualMonth: receivedByActualResult.results,
    };
  }

  /** Collection progress for a calendar period, based on due installments and effective receipts. */
  async receivableCollectionPeriod(input: {
    start: string;
    endExclusive: string;
  }): Promise<ContractReceivableCollectionPeriodRow> {
    const activeContracts = `c.archived_at IS NULL AND c.status IN ('signed', 'performing', 'completed')`;
    const [due, received] = await Promise.all([
      this.db
        .prepare(
          `SELECT COALESCE(SUM(i.amount_cents), 0) AS due_cents, COUNT(*) AS due_count
           FROM payment_installment i
           JOIN contract c ON c.id = i.contract_id
           WHERE ${activeContracts}
             AND i.cancelled_at IS NULL
             AND i.due_date >= ? AND i.due_date < ?`,
        )
        .bind(input.start, input.endExclusive)
        .first<{ due_cents: number; due_count: number }>(),
      this.db
        .prepare(
          `SELECT COALESCE(SUM(r.amount_cents), 0) AS received_cents, COUNT(*) AS received_count
           FROM payment_receipt r
           JOIN payment_installment i ON i.id = r.payment_installment_id
           JOIN contract c ON c.id = i.contract_id
           WHERE ${activeContracts}
             AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM payment_receipt rev
               WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
             )
             AND r.received_date >= ? AND r.received_date < ?`,
        )
        .bind(input.start, input.endExclusive)
        .first<{ received_cents: number; received_count: number }>(),
    ]);
    return {
      due_cents: due?.due_cents ?? 0,
      due_count: due?.due_count ?? 0,
      received_cents: received?.received_cents ?? 0,
      received_count: received?.received_count ?? 0,
    };
  }

  /** Effective received total for a contract: non-void originals without valid reversal. */
  async effectiveReceivedCents(contractId: number): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COALESCE(SUM(r.amount_cents), 0) AS total
         FROM payment_receipt r
         JOIN payment_installment i ON i.id = r.payment_installment_id
         WHERE i.contract_id = ? AND r.voided_at IS NULL
           AND r.reversal_of_receipt_id IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM payment_receipt rev
             WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
           )`,
      )
      .bind(contractId)
      .first<{ total: number }>();
    return row?.total ?? 0;
  }

  hasEffectiveReceipts(contractId: number): Promise<boolean> {
    return this.effectiveReceivedCents(contractId).then((total) => total > 0);
  }

  /**
   * Contract-complete gate: every line item is fully generated, and every live
   * our-contract asset from those items has an acceptance date.
   */
  async assetsAcceptedForCompletion(contractId: number): Promise<boolean> {
    const quantityGap = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM contract_item ci
         LEFT JOIN (
           SELECT contract_item_id, COALESCE(SUM(quantity), 0) AS generated
           FROM asset
           WHERE archived_at IS NULL AND contract_item_id IS NOT NULL
           GROUP BY contract_item_id
         ) g ON g.contract_item_id = ci.id
         WHERE ci.contract_id = ? AND COALESCE(g.generated, 0) < ci.quantity`,
      )
      .bind(contractId)
      .first<{ count: number }>();
    if ((quantityGap?.count ?? 0) > 0) {
      return false;
    }
    const unaccepted = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM asset a
         JOIN contract_item ci ON ci.id = a.contract_item_id
         WHERE ci.contract_id = ?
           AND a.archived_at IS NULL
           AND a.source_type = 'our_contract'
           AND a.acceptance_date IS NULL`,
      )
      .bind(contractId)
      .first<{ count: number }>();
    return (unaccepted?.count ?? 0) === 0;
  }

  /** Open/on_hold linked opportunities eligible for batch win on signing. */
  winnableOpportunities(contractId: number): Promise<Array<{ id: number; status: string }>> {
    return this.db
      .prepare(
        `SELECT o.id, o.status FROM opportunity o
         JOIN contract_opportunity co ON co.opportunity_id = o.id
         WHERE co.contract_id = ? AND o.status IN ('open', 'on_hold')`,
      )
      .bind(contractId)
      .all<{ id: number; status: string }>()
      .then((result) => result.results);
  }

  /** Header stat cards: current values vs end of previous Beijing month. */
  async statsSummary(input: {
    prevEnd: string;
    monthStart: string;
    monthEnd: string;
    prevStart: string;
    yearStart: string;
    yearEndExclusive: string;
  }): Promise<{
    totalNow: number;
    totalPrev: number;
    performingNow: number;
    performingPrev: number;
    monthSignedCents: number;
    monthSignedCentsPrev: number;
    yearSignedActualCents: number;
  }> {
    const [
      totalNow,
      totalPrev,
      performingNow,
      performingPrev,
      monthSigned,
      monthSignedPrev,
      yearSignedActual,
    ] = await Promise.all([
      this.db
        .prepare('SELECT COUNT(*) AS count FROM contract WHERE archived_at IS NULL')
        .first<{ count: number }>(),
      this.db
        .prepare(
          `SELECT COUNT(*) AS count FROM contract
             WHERE archived_at IS NULL AND substr(created_at, 1, 10) <= ?`,
        )
        .bind(input.prevEnd)
        .first<{ count: number }>(),
      this.db
        .prepare(
          `SELECT COUNT(*) AS count FROM contract
             WHERE archived_at IS NULL AND status = 'performing'`,
        )
        .first<{ count: number }>(),
      this.db
        .prepare(
          `SELECT COUNT(*) AS count FROM contract
             WHERE archived_at IS NULL AND status = 'performing'
               AND substr(created_at, 1, 10) <= ?`,
        )
        .bind(input.prevEnd)
        .first<{ count: number }>(),
      this.db
        .prepare(
          `SELECT COALESCE(SUM(amount_cents), 0) AS amount FROM contract
             WHERE archived_at IS NULL AND status IN ('signed', 'performing', 'completed')
               AND sign_date >= ? AND sign_date <= ?`,
        )
        .bind(input.monthStart, input.monthEnd)
        .first<{ amount: number }>(),
      this.db
        .prepare(
          `SELECT COALESCE(SUM(amount_cents), 0) AS amount FROM contract
             WHERE archived_at IS NULL AND status IN ('signed', 'performing', 'completed')
               AND sign_date >= ? AND sign_date <= ?`,
        )
        .bind(input.prevStart, input.prevEnd)
        .first<{ amount: number }>(),
      this.db
        .prepare(
          `SELECT COALESCE(SUM(actual_amount_cents), 0) AS amount FROM contract
             WHERE archived_at IS NULL AND status IN ('signed', 'performing', 'completed')
               AND sign_date >= ? AND sign_date < ?`,
        )
        .bind(input.yearStart, input.yearEndExclusive)
        .first<{ amount: number }>(),
    ]);
    return {
      totalNow: totalNow?.count ?? 0,
      totalPrev: totalPrev?.count ?? 0,
      performingNow: performingNow?.count ?? 0,
      performingPrev: performingPrev?.count ?? 0,
      monthSignedCents: monthSigned?.amount ?? 0,
      monthSignedCentsPrev: monthSignedPrev?.amount ?? 0,
      yearSignedActualCents: yearSignedActual?.amount ?? 0,
    };
  }

  /** Assets whose warranty ends within the next 30 days (home-dashboard caliber). */
  async warrantyExpiringCount(today: string): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM asset
         WHERE archived_at IS NULL AND lifecycle_status != 'retired'
           AND warranty_until IS NOT NULL
           AND warranty_until >= ? AND warranty_until <= date(?, '+30 days')`,
      )
      .bind(today, today)
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  /** Batched customer-side party snapshots for a page of contracts. */
  async partyNames(contractIds: number[]): Promise<{
    buyerNames: Map<number, string>;
    endUserNames: Map<number, string>;
    endUserOrganizationIds: Map<number, number>;
  }> {
    const buyerNames = new Map<number, string>();
    const endUserNames = new Map<number, string>();
    const endUserOrganizationIds = new Map<number, number>();
    if (contractIds.length === 0) return { buyerNames, endUserNames, endUserOrganizationIds };
    const placeholders = contractIds.map(() => '?').join(',');
    const result = await this.db
      .prepare(
        `SELECT contract_id, organization_unit_id, role, name_snapshot FROM contract_party
         WHERE role IN ('buyer', 'end_user') AND contract_id IN (${placeholders})
         ORDER BY contract_id, CASE role WHEN 'buyer' THEN 0 ELSE 1 END, id`,
      )
      .bind(...contractIds)
      .all<{
        contract_id: number;
        organization_unit_id: number;
        role: string;
        name_snapshot: string;
      }>();
    for (const row of result.results) {
      if (row.role === 'buyer' && !buyerNames.has(row.contract_id)) {
        buyerNames.set(row.contract_id, row.name_snapshot);
      }
      if (row.role === 'end_user' && !endUserNames.has(row.contract_id)) {
        endUserNames.set(row.contract_id, row.name_snapshot);
        endUserOrganizationIds.set(row.contract_id, row.organization_unit_id);
      }
    }
    return { buyerNames, endUserNames, endUserOrganizationIds };
  }

  /** Batched linked opportunity titles (first title + extra count) per contract. */
  async opportunityTitles(
    contractIds: number[],
  ): Promise<Map<number, { title: string; extra: number }>> {
    const map = new Map<number, { title: string; extra: number }>();
    if (contractIds.length === 0) return map;
    const placeholders = contractIds.map(() => '?').join(',');
    const result = await this.db
      .prepare(
        `SELECT co.contract_id, o.title FROM contract_opportunity co
         JOIN opportunity o ON o.id = co.opportunity_id
         WHERE co.contract_id IN (${placeholders}) ORDER BY co.contract_id, co.opportunity_id`,
      )
      .bind(...contractIds)
      .all<{ contract_id: number; title: string }>();
    for (const row of result.results) {
      const entry = map.get(row.contract_id);
      if (!entry) map.set(row.contract_id, { title: row.title, extra: 0 });
      else entry.extra += 1;
    }
    return map;
  }

  /** Batched effective received totals (same caliber as receivables list). */
  async receivedTotals(contractIds: number[]): Promise<Map<number, number>> {
    const map = new Map<number, number>();
    if (contractIds.length === 0) return map;
    const placeholders = contractIds.map(() => '?').join(',');
    const result = await this.db
      .prepare(
        `SELECT i.contract_id, COALESCE(SUM(r.amount_cents), 0) AS received
         FROM payment_receipt r
         JOIN payment_installment i ON i.id = r.payment_installment_id
         WHERE i.contract_id IN (${placeholders})
           AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM payment_receipt rev
             WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
           )
         GROUP BY i.contract_id`,
      )
      .bind(...contractIds)
      .all<{ contract_id: number; received: number }>();
    for (const row of result.results) {
      map.set(row.contract_id, row.received);
    }
    return map;
  }

  /** Batched contract items for warranty-end derivation. */
  async itemWarrantyRows(contractIds: number[]): Promise<
    Array<{
      contract_id: number;
      warranty_start_rule: string;
      specified_warranty_start_date: string | null;
      warranty_months: number;
    }>
  > {
    if (contractIds.length === 0) return [];
    const placeholders = contractIds.map(() => '?').join(',');
    const result = await this.db
      .prepare(
        `SELECT contract_id, warranty_start_rule, specified_warranty_start_date, warranty_months
         FROM contract_item WHERE contract_id IN (${placeholders}) ORDER BY contract_id, seq_no`,
      )
      .bind(...contractIds)
      .all<{
        contract_id: number;
        warranty_start_rule: string;
        specified_warranty_start_date: string | null;
        warranty_months: number;
      }>();
    return result.results;
  }

  /** Batched owner display names for a page of contracts. */
  async ownerNames(accountIds: number[]): Promise<Map<number, string>> {
    const map = new Map<number, string>();
    if (accountIds.length === 0) return map;
    const placeholders = accountIds.map(() => '?').join(',');
    const result = await this.db
      .prepare(`SELECT id, display_name FROM account WHERE id IN (${placeholders})`)
      .bind(...accountIds)
      .all<{ id: number; display_name: string }>();
    for (const row of result.results) {
      map.set(row.id, row.display_name);
    }
    return map;
  }
}
