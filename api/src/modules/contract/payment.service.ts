import type { InstallmentViewStatus } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { auditStatement, guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  deriveStatus,
  PaymentRepository,
  type InstallmentRow,
  type ReceiptRow,
} from '../../db/repositories/payment.repository';

interface ServiceBase {
  actor: AccountRow;
  now: string;
  requestId: string;
  ipHash: string | null;
}

function shanghaiToday(nowIso: string): string {
  return new Date(Date.parse(nowIso) + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function toPublicInstallment(row: InstallmentRow, todayShanghai: string, receivedCents: number) {
  const derived = deriveStatus({
    cancelledAt: row.cancelled_at,
    dueDate: row.due_date,
    amountCents: row.amount_cents,
    receivedCents,
    todayShanghai,
  });
  return {
    id: row.id,
    contractId: row.contract_id,
    seqNo: row.seq_no,
    name: row.name,
    dueDate: row.due_date,
    amountCents: row.amount_cents,
    conditionText: row.condition_text,
    cancelledAt: row.cancelled_at,
    cancelReason: row.cancel_reason,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    receivedCents,
    outstandingCents: derived.outstandingCents,
    overdueDays: derived.overdueDays,
    status: derived.status as InstallmentViewStatus,
  };
}

export function toPublicReceipt(row: ReceiptRow) {
  return {
    id: row.id,
    paymentInstallmentId: row.payment_installment_id,
    receivedDate: row.received_date,
    amountCents: row.amount_cents,
    method: row.method,
    referenceNo: row.reference_no,
    remark: row.remark,
    reversalOfReceiptId: row.reversal_of_receipt_id,
    voidedAt: row.voided_at,
    voidReason: row.void_reason,
    createdAt: row.created_at,
  };
}

export class PaymentService {
  constructor(private readonly db: D1Database) {}

  private repo(): PaymentRepository {
    return new PaymentRepository(this.db);
  }

  async listInstallments(contractId: number, nowIso: string) {
    const rows = await this.repo().installmentsByContract(contractId);
    const items = [];
    for (const row of rows) {
      const received = await this.repo().effectiveReceived(row.id);
      items.push(toPublicInstallment(row, shanghaiToday(nowIso), received));
    }
    return { items };
  }

  /** Draft-only full replacement; uncancelled total must equal the contract amount. */
  async replacePlan(input: ServiceBase & {
    contractId: number;
    items: Array<{ seqNo: number; name: string; dueDate: string; amountCents: number; conditionText?: string | null }>;
    rowVersion: number;
  }) {
    const ContractRepository = (await import('../../db/repositories/contract.repository')).ContractRepository;
    const contract = await new ContractRepository(this.db).findById(input.contractId);
    if (!contract || contract.archived_at) throw new AppError('NOT_FOUND', '合同不存在');
    if (contract.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (contract.status !== 'draft') {
      throw new AppError('CONTRACT_STATUS_TRANSITION_INVALID', '仅草稿可整体替换回款计划；签署后调整请用单期操作');
    }
    const seenSeq = new Set<number>();
    let total = 0;
    for (const item of input.items) {
      if (seenSeq.has(item.seqNo)) {
        throw new AppError('VALIDATION_ERROR', `期次序号重复：${item.seqNo}`);
      }
      seenSeq.add(item.seqNo);
      total += item.amountCents;
    }
    if (!Number.isSafeInteger(total)) {
      throw new AppError('VALIDATION_ERROR', '计划总额溢出安全整数范围');
    }
    if (total !== contract.amount_cents) {
      throw new AppError(
        'PAYMENT_PLAN_TOTAL_MISMATCH',
        `未取消回款计划总额必须等于合同金额（当前 ${total}，合同 ${contract.amount_cents}）`,
      );
    }
    const statements: D1PreparedStatement[] = [
      this.db.prepare('DELETE FROM payment_installment WHERE contract_id = ?').bind(input.contractId),
    ];
    for (const item of input.items) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO payment_installment (contract_id, seq_no, name, due_date, amount_cents, condition_text, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(input.contractId, item.seqNo, item.name.trim(), item.dueDate, item.amountCents, item.conditionText ?? null, input.now, input.now),
      );
    }
    statements.push(
      this.db
        .prepare('UPDATE contract SET updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?')
        .bind(input.now, contract.id, input.rowVersion),
    );
    const statement = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'payment_plan.replace',
      entityType: 'contract',
      entityId: contract.id,
      after: { count: input.items.length, total },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'contract', id: contract.id, expectedRowVersion: input.rowVersion }],
    });
    statements.unshift(this.db.prepare(statement.sql).bind(...statement.params));
    try {
      await this.db.batch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('FOREIGN KEY constraint failed') || message.includes('NOT NULL constraint failed')) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw error;
    }
    return this.listInstallments(input.contractId, input.now);
  }

  async adjustDueDate(input: ServiceBase & {
    installmentId: number;
    dueDate: string;
    reason: string;
    rowVersion: number;
  }) {
    const current = await this.loadMutableInstallment(input.installmentId, input.rowVersion);
    const result = await this.db
      .prepare(
        `UPDATE payment_installment SET due_date = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(input.dueDate, input.now, current.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const statement = auditStatement({
      accountId: input.actor.id,
      action: 'payment_plan.adjust_due',
      entityType: 'payment_installment',
      entityId: current.id,
      before: { dueDate: current.due_date },
      after: { dueDate: input.dueDate },
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db.prepare(statement.sql).bind(...statement.params).run();
    return this.getInstallment(current.id, input.now);
  }

  async cancelInstallment(input: ServiceBase & { installmentId: number; rowVersion: number; reason: string }) {
    const current = await this.loadMutableInstallment(input.installmentId, input.rowVersion);
    if (current.cancelled_at !== null) {
      throw new AppError('INSTALLMENT_STATUS_CONFLICT', '期次已取消');
    }
    const received = await this.repo().effectiveReceived(current.id);
    if (received > 0) {
      throw new AppError('INSTALLMENT_HAS_RECEIPTS', '已有有效回款的期次不能取消');
    }
    await this.assertSignedPlanTotal(current.contract_id, -current.amount_cents);
    await this.applyCancel(current.id, input.actor.id, input.reason, input.now, input.rowVersion, input.requestId, input.ipHash);
    return this.getInstallment(current.id, input.now);
  }

  /** After sign, uncancelled installment totals must still equal the contract amount. */
  private async assertSignedPlanTotal(contractId: number, deltaCents: number): Promise<void> {
    const row = await this.db
      .prepare(
        `SELECT c.status, c.amount_cents AS amount,
                (SELECT COALESCE(SUM(amount_cents), 0) FROM payment_installment
                 WHERE contract_id = c.id AND cancelled_at IS NULL) AS planned
         FROM contract c WHERE c.id = ?`,
      )
      .bind(contractId)
      .first<{ status: string; amount: number; planned: number }>();
    if (!row || row.status === 'draft' || row.status === 'cancelled') return;
    if (row.planned + deltaCents !== row.amount) {
      throw new AppError(
        'INSTALLMENT_PLAN_TOTAL_MISMATCH',
        '签署后取消或恢复期次后，未取消计划合计必须仍等于合同金额',
      );
    }
  }

  private async applyCancel(
    id: number,
    actorId: number,
    reason: string,
    now: string,
    rowVersion: number,
    requestId: string,
    ipHash: string | null,
  ): Promise<void> {
    const result = await this.db
      .prepare(
        `UPDATE payment_installment SET cancelled_at = ?, cancelled_by_account_id = ?, cancel_reason = ?,
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND cancelled_at IS NULL`,
      )
      .bind(now, actorId, reason, now, id, rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const statement = auditStatement({
      accountId: actorId,
      action: 'payment_plan.cancel_installment',
      entityType: 'payment_installment',
      entityId: id,
      before: { cancelled: false },
      after: { cancelled: true },
      reason,
      requestId,
      ipHash,
      createdAt: now,
    });
    await this.db.prepare(statement.sql).bind(...statement.params).run();
  }

  async restoreInstallment(input: ServiceBase & { installmentId: number; rowVersion: number }) {
    const repo = this.repo();
    const current = await repo.findInstallment(input.installmentId);
    if (!current) throw new AppError('NOT_FOUND', '期次不存在');
    if (current.cancelled_at === null) {
      throw new AppError('INSTALLMENT_STATUS_CONFLICT', '期次未处于取消状态');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    await this.assertSignedPlanTotal(current.contract_id, current.amount_cents);
    const result = await this.db
      .prepare(
        `UPDATE payment_installment SET cancelled_at = NULL, cancelled_by_account_id = NULL, cancel_reason = NULL,
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND cancelled_at IS NOT NULL`,
      )
      .bind(input.now, current.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const statement = auditStatement({
      accountId: input.actor.id,
      action: 'payment_plan.restore_installment',
      entityType: 'payment_installment',
      entityId: current.id,
      before: { cancelled: true },
      after: { cancelled: false },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db.prepare(statement.sql).bind(...statement.params).run();
    return this.getInstallment(current.id, input.now);
  }

  private async loadMutableInstallment(id: number, rowVersion: number): Promise<InstallmentRow> {
    const current = await this.repo().findInstallment(id);
    if (!current) throw new AppError('NOT_FOUND', '期次不存在');
    if (current.row_version !== rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    return current;
  }

  async getInstallment(id: number, nowIso: string) {
    const repo = this.repo();
    const row = await repo.findInstallment(id);
    if (!row) throw new AppError('NOT_FOUND', '期次不存在');
    const received = await repo.effectiveReceived(id);
    return toPublicInstallment(row, shanghaiToday(nowIso), received);
  }

  async listReceipts(installmentId: number, nowIso: string) {
    const repo = this.repo();
    const rows = await repo.receiptsByInstallment(installmentId);
    const effective = await repo.effectiveReceived(installmentId);
    return {
      items: rows.map(toPublicReceipt),
      effectiveReceivedCents: effective,
      installment: await this.getInstallment(installmentId, nowIso),
    };
  }

  /**
   * Registration batch: the in-batch guard recomputes headroom so concurrent
   * registrations cannot overshoot the plan amount.
   */
  async registerReceipt(input: ServiceBase & {
    installmentId: number;
    receivedDate?: string;
    amountCents?: number;
    method?: string;
    referenceNo?: string | null;
    remark?: string | null;
  }) {
    const repo = this.repo();
    const current = await repo.findInstallment(input.installmentId);
    if (!current) throw new AppError('NOT_FOUND', '期次不存在');
    if (current.cancelled_at !== null) {
      throw new AppError('INSTALLMENT_STATUS_CONFLICT', '已取消期次不能登记回款');
    }
    const today = shanghaiToday(input.now);
    const receivedDate = input.receivedDate ?? today;
    const amountCents = input.amountCents ?? 0;
    const method = input.method ?? 'bank_transfer';
    if (receivedDate > today) {
      throw new AppError('PAYMENT_FUTURE_DATE_INVALID', '回款日期不能是未来日期');
    }
    const effectiveBefore = await repo.effectiveReceived(current.id);
    if (effectiveBefore + amountCents > current.amount_cents) {
      throw new AppError(
        'PAYMENT_OVER_RECEIPT',
        `累计有效实收将超过期次金额（已收 ${effectiveBefore}，本次 ${amountCents}，上限 ${current.amount_cents}）`,
      );
    }
    const insert = this.db
      .prepare(
        `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method,
           reference_no, remark, created_by_account_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        current.id,
        receivedDate,
        amountCents,
        method,
        input.referenceNo ?? null,
        input.remark ?? null,
        input.actor.id,
        input.now,
      );
    const guardSql = `INSERT INTO audit_log (
        account_id, action, entity_type, entity_id, before_json, after_json, request_id, created_at
      ) SELECT ?, CASE WHEN (
          COALESCE((SELECT SUM(amount_cents) FROM payment_receipt r WHERE r.payment_installment_id = ?
            AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL AND NOT EXISTS (
              SELECT 1 FROM payment_receipt rev WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL)), 0)
          <= ?) THEN 'payment_receipt.create' ELSE NULL END,
        'payment_receipt', NULL, ?, ?, ?, ?`;
    const guard = this.db
      .prepare(guardSql)
      .bind(
        input.actor.id,
        current.id,
        current.amount_cents,
        JSON.stringify({ amountCents: input.amountCents }),
        JSON.stringify({ receivedDate: input.receivedDate, method: input.method }),
        input.requestId,
        input.now,
      );
    try {
      await this.db.batch([insert, guard]);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('NOT NULL constraint failed')) {
        throw new AppError('PAYMENT_OVER_RECEIPT', '并发登记导致累计实收超限，本次登记已回滚');
      }
      throw error;
    }
    const receiptRow = await this.db
      .prepare('SELECT * FROM payment_receipt WHERE payment_installment_id = ? ORDER BY id DESC LIMIT 1')
      .bind(current.id)
      .first<ReceiptRow>();
    return toPublicReceipt(receiptRow!);
  }

  async voidReceipt(input: ServiceBase & { receiptId: number; reason: string }) {
    const repo = this.repo();
    const receipt = await repo.findReceipt(input.receiptId);
    if (!receipt) throw new AppError('NOT_FOUND', '回款记录不存在');
    if (receipt.voided_at !== null) {
      throw new AppError('PAYMENT_RECEIPT_ALREADY_VOIDED', '记录已作废');
    }
    if (await repo.hasActiveReversal(receipt.id)) {
      throw new AppError('PAYMENT_REVERSAL_INVALID', '已被有效冲正的记录不能再作废');
    }
    const result = await this.db
      .prepare(
        `UPDATE payment_receipt SET voided_at = ?, voided_by_account_id = ?, void_reason = ?
         WHERE id = ? AND voided_at IS NULL`,
      )
      .bind(input.now, input.actor.id, input.reason.trim(), receipt.id)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const statement = auditStatement({
      accountId: input.actor.id,
      action: 'payment_receipt.void',
      entityType: 'payment_receipt',
      entityId: receipt.id,
      before: { amountCents: receipt.amount_cents, voided: false },
      after: { voided: true },
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db.prepare(statement.sql).bind(...statement.params).run();
    return this.listReceipts(receipt.payment_installment_id, input.now);
  }

  async reverseReceipt(input: ServiceBase & {
    receiptId: number;
    receivedDate: string;
    reason: string;
  }) {
    const repo = this.repo();
    const original = await repo.findReceipt(input.receiptId);
    if (!original) throw new AppError('NOT_FOUND', '原回款记录不存在');
    if (original.reversal_of_receipt_id !== null) {
      throw new AppError('PAYMENT_REVERSAL_INVALID', '冲正记录不能再次冲正');
    }
    if (original.voided_at !== null) {
      throw new AppError('PAYMENT_RECEIPT_IMMUTABLE', '已作废记录不能冲正');
    }
    if (await repo.hasActiveReversal(original.id)) {
      throw new AppError('PAYMENT_REVERSAL_DUPLICATE', '该记录已存在有效冲正');
    }
    const today = shanghaiToday(input.now);
    if (input.receivedDate > today) {
      throw new AppError('PAYMENT_FUTURE_DATE_INVALID', '冲正日期不能是未来日期');
    }
    const reversalInsert = this.db
      .prepare(
        `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method,
           reference_no, remark, reversal_of_receipt_id, created_by_account_id, created_at)
         SELECT payment_installment_id, ?, amount_cents, method, reference_no, ?, ?, ?, ?
         FROM payment_receipt WHERE id = ?`,
      )
      .bind(input.receivedDate, `冲正：${input.reason}`, original.id, input.actor.id, input.now, original.id);
    // Explicit existence+state guard: payment_receipt has no row_version column.
    const explicitAudit = this.db
      .prepare(
        `INSERT INTO audit_log (
           account_id, action, entity_type, entity_id, before_json, after_json, reason, request_id, ip_hash, created_at
         ) SELECT ?, CASE WHEN EXISTS (
             SELECT 1 FROM payment_receipt WHERE id = ? AND voided_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM payment_receipt rev WHERE rev.reversal_of_receipt_id = payment_receipt.id AND rev.voided_at IS NULL)
           ) THEN ? ELSE NULL END,
           'payment_receipt', ?, ?, ?, ?, ?, ?, ?`,
      )
      .bind(
        input.actor.id,
        original.id,
        'payment_receipt.reverse',
        original.id,
        JSON.stringify({ amountCents: original.amount_cents }),
        JSON.stringify({ reversed: true }),
        input.reason,
        input.requestId,
        input.ipHash,
        input.now,
      );
    try {
      await this.db.batch([reversalInsert, explicitAudit]);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('NOT NULL constraint failed')) {
        throw new AppError('PAYMENT_REVERSAL_DUPLICATE', '该记录已存在有效冲正或状态已变化');
      }
      throw error;
    }
    const reversalRow = await this.db
      .prepare(
        'SELECT * FROM payment_receipt WHERE reversal_of_receipt_id = ? AND voided_at IS NULL ORDER BY id DESC LIMIT 1',
      )
      .bind(original.id)
      .first<ReceiptRow>();
    return toPublicReceipt(reversalRow!);
  }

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
    nowIso: string;
  }) {
    const today = shanghaiToday(input.nowIso);
    const { rows, total } = await this.repo().ledger({ ...input, todayShanghai: today });
    return {
      items: rows.map((row) => ({
        ...toPublicInstallment(row, today, row.received),
        contractNo: row.contract_no,
        contractTitle: row.contract_title,
      })),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }
}
