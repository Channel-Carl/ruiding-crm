import type { ContractStatus } from '@ruiding/shared';

export type ContractRow = {
  id: number;
  contract_no: string;
  title: string;
  status: string;
  sign_date: string | null;
  effective_date: string | null;
  amount_cents: number;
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
  contract_id: number;
  tracking_no: string | null;
  shipped_at: string | null;
  recipient_address: string | null;
  recipient_contact: string | null;
  remark: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
};

export type ContractReceivableRow = ContractRow & { received_cents: number };

const SORT_COLUMNS: Record<string, string> = {
  signDate: 'c.sign_date',
  createdAt: 'c.created_at',
  amountCents: 'c.amount_cents',
  title: 'c.title',
};

export function contractSortColumn(sortKey: string | undefined): string {
  return SORT_COLUMNS[sortKey ?? ''] ?? 'c.sign_date';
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
    endUserOrganizationId?: number;
    ownerAccountId?: number;
    status?: ContractStatus;
    signDateFrom?: string;
    signDateTo?: string;
    archived?: boolean;
    sortColumn: string;
    page: number;
    pageSize: number;
  }): Promise<{ rows: ContractRow[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (!input.archived) where.push('c.archived_at IS NULL');
    if (input.q) {
      where.push(`(c.title LIKE ? ESCAPE '\\' OR c.contract_no LIKE ? ESCAPE '\\')`);
      const like = `%${input.q}%`;
      params.push(like, like);
    }
    if (input.organizationUnitId) {
      where.push(
        'EXISTS (SELECT 1 FROM contract_party p WHERE p.contract_id = c.id AND p.organization_unit_id = ?)',
      );
      params.push(input.organizationUnitId);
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
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM contract c ${whereClause}`)
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT c.* FROM contract c ${whereClause}
         ORDER BY (c.sign_date IS NULL) ASC, ${input.sortColumn} DESC, c.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<ContractRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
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
      .prepare('SELECT * FROM contract_item WHERE contract_id = ? ORDER BY seq_no')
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
        `SELECT * FROM contract_shipment
         WHERE contract_id = ? AND archived_at IS NULL
         ORDER BY (shipped_at IS NULL) ASC, shipped_at DESC, id DESC`,
      )
      .bind(contractId)
      .all()
      .then((result) => result.results as never);
  }

  async listReceivables(input: {
    q?: string;
    outstandingOnly?: boolean;
    page: number;
    pageSize: number;
  }): Promise<{ rows: ContractReceivableRow[]; total: number }> {
    const where: string[] = [
      'c.archived_at IS NULL',
      "c.status IN ('signed', 'performing', 'completed')",
    ];
    const params: unknown[] = [];
    if (input.q) {
      where.push(`(c.title LIKE ? ESCAPE '\\' OR c.contract_no LIKE ? ESCAPE '\\')`);
      const like = `%${input.q}%`;
      params.push(like, like);
    }
    const receivedSubquery = `(
      SELECT i.contract_id, COALESCE(SUM(r.amount_cents), 0) AS received_cents
      FROM payment_receipt r
      JOIN payment_installment i ON i.id = r.payment_installment_id
      WHERE r.voided_at IS NULL
        AND r.reversal_of_receipt_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM payment_receipt rev
          WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
        )
      GROUP BY i.contract_id
    )`;
    if (input.outstandingOnly) {
      where.push(`c.amount_cents > COALESCE(rec.received_cents, 0)`);
    }
    const whereClause = `WHERE ${where.join(' AND ')}`;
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
         ORDER BY (c.amount_cents - COALESCE(rec.received_cents, 0)) DESC, c.sign_date DESC, c.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<ContractReceivableRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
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
}
