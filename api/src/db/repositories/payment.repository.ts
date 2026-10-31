import type { InstallmentViewStatus } from '@ruiding/shared';
import { escapeLike } from '../../lib/query';

// Alias r is the original receipt in both the preview and guarded reverse writes.
export const RECEIPT_MUTABLE_CONTRACT_SQL = `EXISTS (
  SELECT 1 FROM payment_installment i JOIN contract c ON c.id=i.contract_id
  WHERE i.id=r.payment_installment_id AND c.archived_at IS NULL
    AND c.status IN ('draft','signed','performing')
)`;

export type InstallmentRow = {
  id: number;
  contract_id: number;
  seq_no: number;
  name: string;
  due_date: string;
  amount_cents: number;
  condition_text: string | null;
  cancelled_at: string | null;
  cancelled_by_account_id: number | null;
  cancel_reason: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
};

export type ReceiptRow = {
  id: number;
  payment_installment_id: number;
  received_date: string;
  amount_cents: number;
  method: string;
  reference_no: string | null;
  remark: string | null;
  idempotency_key: string | null;
  reversal_of_receipt_id: number | null;
  voided_at: string | null;
  void_reason: string | null;
  created_by_account_id: number;
  created_at: string;
};

export class PaymentRepository {
  constructor(private readonly db: D1Database) {}

  findInstallment(id: number): Promise<InstallmentRow | null> {
    return this.db
      .prepare('SELECT * FROM payment_installment WHERE id = ?')
      .bind(id)
      .first<InstallmentRow>();
  }

  installmentsByContract(contractId: number): Promise<InstallmentRow[]> {
    return this.db
      .prepare('SELECT * FROM payment_installment WHERE contract_id = ? ORDER BY seq_no')
      .bind(contractId)
      .all()
      .then((result) => result.results as never);
  }

  findReceipt(id: number): Promise<ReceiptRow | null> {
    return this.db
      .prepare('SELECT * FROM payment_receipt WHERE id = ?')
      .bind(id)
      .first<ReceiptRow>();
  }

  findReceiptByIdempotencyKey(
    installmentId: number,
    idempotencyKey: string,
  ): Promise<ReceiptRow | null> {
    return this.db
      .prepare(
        `SELECT * FROM payment_receipt
         WHERE payment_installment_id = ? AND idempotency_key = ? LIMIT 1`,
      )
      .bind(installmentId, idempotencyKey)
      .first<ReceiptRow>();
  }

  receiptsByInstallment(installmentId: number): Promise<ReceiptRow[]> {
    return this.db
      .prepare(
        'SELECT * FROM payment_receipt WHERE payment_installment_id = ? ORDER BY received_date DESC, id DESC',
      )
      .bind(installmentId)
      .all()
      .then((result) => result.results as never);
  }

  /** Effective received for an installment: non-void, non-reversed originals; reversal rows never count. */
  async effectiveReceived(installmentId: number): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payment_receipt r
         WHERE r.payment_installment_id = ? AND r.voided_at IS NULL
           AND r.reversal_of_receipt_id IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM payment_receipt rev
             WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
           )`,
      )
      .bind(installmentId)
      .first<{ total: number }>();
    return row?.total ?? 0;
  }

  async effectiveReceivedByInstallmentIds(installmentIds: number[]): Promise<Map<number, number>> {
    const totals = new Map<number, number>();
    if (installmentIds.length === 0) return totals;
    const placeholders = installmentIds.map(() => '?').join(',');
    const rows = await this.db
      .prepare(
        `SELECT r.payment_installment_id AS installment_id,
                COALESCE(SUM(r.amount_cents), 0) AS total
         FROM payment_receipt r
         WHERE r.payment_installment_id IN (${placeholders})
           AND r.voided_at IS NULL
           AND r.reversal_of_receipt_id IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM payment_receipt rev
             WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
           )
         GROUP BY r.payment_installment_id`,
      )
      .bind(...installmentIds)
      .all<{ installment_id: number; total: number }>();
    for (const row of rows.results) {
      totals.set(row.installment_id, row.total);
    }
    return totals;
  }

  receiptsByContract(contractId: number): Promise<ReceiptRow[]> {
    return this.db
      .prepare(
        `SELECT r.* FROM payment_receipt r
         JOIN payment_installment pi ON pi.id = r.payment_installment_id
         WHERE pi.contract_id = ?
         ORDER BY r.received_date DESC, r.id DESC`,
      )
      .bind(contractId)
      .all()
      .then((result) => result.results as ReceiptRow[]);
  }

  hasActiveReversal(receiptId: number): Promise<boolean> {
    return this.db
      .prepare(
        'SELECT id FROM payment_receipt WHERE reversal_of_receipt_id = ? AND voided_at IS NULL LIMIT 1',
      )
      .bind(receiptId)
      .first()
      .then((row) => row !== null);
  }

  /**
   * Ledger page without N+1: one query joining contract + installment with a
   * correlated effective-received subquery; pagination via LIMIT/OFFSET.
   */
  async ledger(input: {
    contractNo?: string;
    organizationUnitId?: number;
    ownerAccountId?: number;
    status?: InstallmentViewStatus;
    dueFrom?: string;
    dueTo?: string;
    receivedFrom?: string;
    receivedTo?: string;
    page: number;
    pageSize: number;
    todayShanghai: string;
  }): Promise<{
    rows: Array<
      InstallmentRow & {
        contract_no: string;
        contract_title: string;
        owner_account_id: number;
        received: number;
      }
    >;
    total: number;
  }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (input.contractNo) {
      where.push(`c.contract_no LIKE ? ESCAPE '\\'`);
      params.push(`%${escapeLike(input.contractNo)}%`);
    }
    if (input.organizationUnitId) {
      where.push(
        'EXISTS (SELECT 1 FROM contract_party p WHERE p.contract_id = c.id AND p.organization_unit_id = ?)',
      );
      params.push(input.organizationUnitId);
    }
    if (input.ownerAccountId) {
      where.push('c.owner_account_id = ?');
      params.push(input.ownerAccountId);
    }
    if (input.dueFrom) {
      where.push('i.due_date >= ?');
      params.push(input.dueFrom);
    }
    if (input.dueTo) {
      where.push('i.due_date <= ?');
      params.push(input.dueTo);
    }
    if (input.receivedFrom || input.receivedTo) {
      where.push(
        `EXISTS (SELECT 1 FROM payment_receipt r2 WHERE r2.payment_installment_id = i.id
           AND r2.voided_at IS NULL AND r2.reversal_of_receipt_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM payment_receipt rev2
             WHERE rev2.reversal_of_receipt_id = r2.id AND rev2.voided_at IS NULL)
           AND r2.received_date >= COALESCE(?, '0000-01-01')
           AND r2.received_date <= COALESCE(?, '9999-12-31'))`,
      );
      params.push(input.receivedFrom ?? null, input.receivedTo ?? null);
    }
    if (input.status) {
      switch (input.status) {
        case 'paid':
          where.push('(i.cancelled_at IS NOT NULL OR COALESCE(eff.total, 0) >= i.amount_cents)');
          break;
        case 'partial':
          where.push(
            'i.cancelled_at IS NULL AND COALESCE(eff.total, 0) > 0 AND COALESCE(eff.total, 0) < i.amount_cents',
          );
          break;
        case 'overdue':
          where.push('i.cancelled_at IS NULL AND COALESCE(eff.total, 0) < i.amount_cents AND i.due_date < ?');
          params.push(input.todayShanghai);
          break;
        case 'due':
          where.push('i.cancelled_at IS NULL AND COALESCE(eff.total, 0) = 0 AND i.due_date = ?');
          params.push(input.todayShanghai);
          break;
        default:
          where.push(
            'i.cancelled_at IS NULL AND COALESCE(eff.total, 0) < i.amount_cents AND i.due_date > ?',
          );
          params.push(input.todayShanghai);
      }
    }
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM payment_installment i
         JOIN contract c ON c.id = i.contract_id
         LEFT JOIN (SELECT r.payment_installment_id, SUM(r.amount_cents) AS total
                    FROM payment_receipt r
                    WHERE r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
                      AND NOT EXISTS (SELECT 1 FROM payment_receipt rev
                        WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL)
                    GROUP BY r.payment_installment_id) eff
           ON eff.payment_installment_id = i.id
         ${whereClause}`,
      )
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT i.*, c.contract_no, c.title AS contract_title, c.owner_account_id,
                COALESCE((SELECT SUM(amount_cents) FROM payment_receipt r
                  WHERE r.payment_installment_id = i.id AND r.voided_at IS NULL
                    AND r.reversal_of_receipt_id IS NULL
                    AND NOT EXISTS (SELECT 1 FROM payment_receipt rev
                      WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL)), 0) AS received
         FROM payment_installment i
         JOIN contract c ON c.id = i.contract_id
         LEFT JOIN (SELECT r.payment_installment_id, SUM(r.amount_cents) AS total
                    FROM payment_receipt r
                    WHERE r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
                      AND NOT EXISTS (SELECT 1 FROM payment_receipt rev
                        WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL)
                    GROUP BY r.payment_installment_id) eff
           ON eff.payment_installment_id = i.id
         ${whereClause}
         ORDER BY i.due_date ASC, i.id ASC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all();
    return { rows: rows.results as never, total: countRow?.count ?? 0 };
  }
}

/**
 * Frozen view-status computation shared by detail and ledger responses.
 * Single source of truth — `diff` is dueDate − today, so a negative diff is overdue.
 */
export function deriveStatus(input: {
  cancelledAt: string | null;
  dueDate: string;
  amountCents: number;
  receivedCents: number;
  todayShanghai: string;
}): { status: InstallmentViewStatus; outstandingCents: number; overdueDays: number } {
  const outstanding = Math.max(0, input.amountCents - input.receivedCents);
  if (input.cancelledAt !== null) {
    return { status: 'upcoming', outstandingCents: input.amountCents, overdueDays: 0 };
  }
  if (input.receivedCents >= input.amountCents) {
    return { status: 'paid', outstandingCents: 0, overdueDays: 0 };
  }
  const diff = Math.round(
    (Date.parse(`${input.dueDate}T00:00:00Z`) - Date.parse(`${input.todayShanghai}T00:00:00Z`)) /
      86_400_000,
  );
  if (input.receivedCents === 0 && diff < 0) {
    return { status: 'overdue', outstandingCents: outstanding, overdueDays: -diff };
  }
  if (input.receivedCents === 0 && diff === 0) {
    return { status: 'due', outstandingCents: outstanding, overdueDays: 0 };
  }
  if (input.receivedCents === 0) {
    return { status: 'upcoming', outstandingCents: outstanding, overdueDays: 0 };
  }
  return { status: 'partial', outstandingCents: outstanding, overdueDays: Math.max(0, -diff) };
}
