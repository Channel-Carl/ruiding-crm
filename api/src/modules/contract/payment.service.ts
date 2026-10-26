import { contractChildAudit } from '../../db/transaction/contract-audit';
import { auditInputDigest } from '../../lib/audit-digest';
import { formatYuan, type ErrorCode, type InstallmentViewStatus } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import {
  CONTRACT_RECEIVABLE_TARGET_SQL,
  EFFECTIVE_CONTRACT_RECEIVED_SQL,
  EFFECTIVE_RECEIPT_WHERE_CLAUSE,
  contractReceivableTargetCents,
} from '../../lib/payment-sql';
import { shanghaiToday } from '../../lib/payment-status';
import { guardedAuditStatement, auditObjectSql } from '../../db/transaction/audit-and-settings';
import {
  isGuardedAuditFailure,
  isUniqueConstraintFailure,
  runGuardedBatch,
} from '../../db/transaction/guarded-batch';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  deriveStatus,
  PaymentRepository,
  RECEIPT_MUTABLE_CONTRACT_SQL,
  type InstallmentRow,
  type ReceiptRow,
} from '../../db/repositories/payment.repository';

interface ServiceBase {
  actor: AccountRow;
  now: string;
  requestId: string;
  ipHash: string | null;
}

function matchesReceiptRequest(
  row: ReceiptRow,
  input: {
    receivedDate: string;
    amountCents: number;
    method: string;
    referenceNo: string | null;
    remark: string | null;
  },
): boolean {
  return (
    row.received_date === input.receivedDate &&
    row.amount_cents === input.amountCents &&
    row.method === input.method &&
    row.reference_no === input.referenceNo &&
    row.remark === input.remark
  );
}

export function toPublicInstallment(
  row: InstallmentRow,
  todayShanghai: string,
  receivedCents: number,
) {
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

const RECEIPT_AUDIT_COLUMNS = {
  id: 'id',
  paymentInstallmentId: 'payment_installment_id',
  receivedDate: 'received_date',
  amountCents: 'amount_cents',
  method: 'method',
  referenceNo: 'reference_no',
  remark: 'remark',
  reversalOfReceiptId: 'reversal_of_receipt_id',
  voidedAt: 'voided_at',
  voidReason: 'void_reason',
  createdAt: 'created_at',
};
function receiptStoredSnapshot() {
  return auditObjectSql({
    ...Object.fromEntries(
      Object.entries(RECEIPT_AUDIT_COLUMNS).map(([key, column]) => [key, { sql: `r.${column}` }]),
    ),
    contractId: { sql: 'i.contract_id' },
  });
}
function installmentSnapshot(row: InstallmentRow) {
  return {
    installmentId: row.id,
    contractId: row.contract_id,
    seqNo: row.seq_no,
    name: row.name,
    dueDate: row.due_date,
    amountCents: row.amount_cents,
    conditionText: row.condition_text,
    cancelledAt: row.cancelled_at,
    cancelReason: row.cancel_reason,
    rowVersion: row.row_version,
    cancelledByAccountId: row.cancelled_by_account_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
function installmentStoredSnapshot(
  overrides: Record<string, { sql: string; params?: unknown[] }> = {},
) {
  return auditObjectSql({
    ...Object.fromEntries(
      Object.entries({
        installmentId: 'id',
        contractId: 'contract_id',
        seqNo: 'seq_no',
        name: 'name',
        dueDate: 'due_date',
        amountCents: 'amount_cents',
        conditionText: 'condition_text',
        cancelledAt: 'cancelled_at',
        cancelReason: 'cancel_reason',
        rowVersion: 'row_version',
        cancelledByAccountId: 'cancelled_by_account_id',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      }).map(([key, column]) => [key, { sql: `i.${column}` }]),
    ),
    ...overrides,
  });
}

export class PaymentService {
  constructor(private readonly db: D1Database) {}

  private repo(): PaymentRepository {
    return new PaymentRepository(this.db);
  }

  private planAudit(
    input: ServiceBase,
    operationId: string,
    action: 'create' | 'remove',
    where: string,
    params: unknown[],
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
      'payment_installment',
      action,
      where,
      params,
    );
  }

  async listInstallments(contractId: number, nowIso: string) {
    const rows = await this.repo().installmentsByContract(contractId);
    const receivedMap = await this.repo().effectiveReceivedByInstallmentIds(
      rows.map((row) => row.id),
    );
    const today = shanghaiToday(nowIso);
    const items = rows.map((row) => toPublicInstallment(row, today, receivedMap.get(row.id) ?? 0));
    return { items };
  }

  async contractPaymentFeed(contractId: number, nowIso: string) {
    const rows = await this.repo().installmentsByContract(contractId);
    const receivedMap = await this.repo().effectiveReceivedByInstallmentIds(
      rows.map((row) => row.id),
    );
    const today = shanghaiToday(nowIso);
    const receipts = await this.repo().receiptsByContract(contractId);
    return {
      installments: rows.map((row) =>
        toPublicInstallment(row, today, receivedMap.get(row.id) ?? 0),
      ),
      receipts: receipts.map(toPublicReceipt),
    };
  }

  /**
   * Idempotent V1 helper: if a signed/performing (or draft) contract has no
   * uncancelled installments, create one matching the contract amount so
   * receipts can be registered without a draft-only PUT replace.
   */
  async ensureDefaultPlan(input: ServiceBase & { contractId: number }) {
    const ContractRepository = (await import('../../db/repositories/contract.repository'))
      .ContractRepository;
    const contract = await new ContractRepository(this.db).findById(input.contractId);
    if (!contract || contract.archived_at)
      throw new AppError('NOT_FOUND', '找不到这份合同。请返回列表刷新后再打开。');
    if (contract.status === 'cancelled' || contract.status === 'completed') {
      throw new AppError(
        'CONTRACT_TERMINAL_EDIT_FORBIDDEN',
        '已完成或已作废的合同不能再生成回款计划。请打开合同确认当前状态。',
      );
    }

    const existing = await this.listInstallments(input.contractId, input.now);
    if (existing.items.some((item) => item.cancelledAt === null)) {
      return existing;
    }
    const receivableTarget = contractReceivableTargetCents(contract);
    if (receivableTarget <= 0) {
      throw new AppError(
        'CONTRACT_ZERO_AMOUNT_NOT_SIGNABLE',
        '合同金额是 0 元，无法生成回款计划。请先填写合同金额。',
      );
    }

    const seqRow = await this.db
      .prepare(
        'SELECT COALESCE(MAX(seq_no), 0) AS maxSeq FROM payment_installment WHERE contract_id = ?',
      )
      .bind(contract.id)
      .first<{ maxSeq: number }>();
    const seqNo = (seqRow?.maxSeq ?? 0) + 1;
    const dueDate = contract.sign_date ?? shanghaiToday(input.now);

    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO payment_installment (contract_id, seq_no, name, due_date, amount_cents, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(contract.id, seqNo, '合同到款', dueDate, receivableTarget, input.now, input.now),
      this.db
        .prepare(
          `UPDATE contract SET updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND archived_at IS NULL
             AND status NOT IN ('cancelled', 'completed')`,
        )
        .bind(input.now, contract.id, contract.row_version),
    ];
    const statement = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'payment_plan.ensure_default',
      entityType: 'contract',
      entityId: contract.id,
      before: { rowVersion: contract.row_version },
      after: { rowVersion: contract.row_version + 1 },
      requireCondition: {
        sql: "NOT EXISTS(SELECT 1 FROM payment_installment WHERE contract_id=? AND cancelled_at IS NULL) AND EXISTS(SELECT 1 FROM contract WHERE id=? AND archived_at IS NULL AND status NOT IN ('cancelled','completed'))",
        params: [contract.id, contract.id],
      },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'contract', id: contract.id, expectedRowVersion: contract.row_version }],
    });
    statements.splice(
      1,
      0,
      this.planAudit(
        input,
        statement.operationId,
        'create',
        'r.id=last_insert_rowid() AND changes()=1',
        [],
      ),
    );
    statements.unshift(this.db.prepare(statement.sql).bind(...statement.params));
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error) || isUniqueConstraintFailure(error, 'payment_installment')) {
        const fresh = await this.listInstallments(input.contractId, input.now);
        const activeItems = fresh.items.filter((item) => item.cancelledAt === null);
        const activeTotal = activeItems.reduce((acc, item) => acc + item.amountCents, 0);
        if (activeItems.length > 0 && activeTotal === receivableTarget) {
          return fresh;
        }
        if (isGuardedAuditFailure(error)) {
          throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
        }
      }
      throw error;
    }
    return this.listInstallments(input.contractId, input.now);
  }

  /** Draft-only full replacement; uncancelled total must equal the contract amount. */
  async replacePlan(
    input: ServiceBase & {
      contractId: number;
      items: Array<{
        seqNo: number;
        name: string;
        dueDate: string;
        amountCents: number;
        conditionText?: string | null;
      }>;
      rowVersion: number;
    },
  ) {
    const ContractRepository = (await import('../../db/repositories/contract.repository'))
      .ContractRepository;
    const contract = await new ContractRepository(this.db).findById(input.contractId);
    if (!contract || contract.archived_at)
      throw new AppError('NOT_FOUND', '找不到这份合同。请返回列表刷新后再打开。');
    if (contract.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (contract.status !== 'draft') {
      throw new AppError(
        'CONTRACT_STATUS_TRANSITION_INVALID',
        '合同已签署，不能一次改完整张回款计划。请逐期调整。',
      );
    }
    const seenSeq = new Set<number>();
    let total = 0;
    for (const item of input.items) {
      if (seenSeq.has(item.seqNo)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `回款计划里有重复的期次编号 ${item.seqNo}，请改成不重复后再保存`,
        );
      }
      seenSeq.add(item.seqNo);
      total += item.amountCents;
    }
    if (!Number.isSafeInteger(total)) {
      throw new AppError('VALIDATION_ERROR', '回款计划金额太大，系统存不下，请核对后再保存');
    }
    const receivableTarget = contractReceivableTargetCents(contract);
    if (total !== receivableTarget) {
      throw new AppError(
        'PAYMENT_PLAN_TOTAL_MISMATCH',
        `未取消各期合计 ${formatYuan(total)}，合同金额 ${formatYuan(receivableTarget)}，两边必须一致。请调整各期金额后再保存。`,
      );
    }
    const operationId = crypto.randomUUID();
    const statements: D1PreparedStatement[] = [
      this.planAudit(input, operationId, 'remove', 'r.contract_id=?', [contract.id]),
      this.db
        .prepare('DELETE FROM payment_installment WHERE contract_id = ?')
        .bind(input.contractId),
    ];
    for (const item of input.items) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO payment_installment (contract_id, seq_no, name, due_date, amount_cents, condition_text, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            input.contractId,
            item.seqNo,
            item.name.trim(),
            item.dueDate,
            item.amountCents,
            item.conditionText ?? null,
            input.now,
            input.now,
          ),
      );
      statements.push(
        this.planAudit(
          input,
          operationId,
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
        .bind(input.now, contract.id, input.rowVersion),
    );
    const statement = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'payment_plan.replace',
      entityType: 'contract',
      entityId: contract.id,
      before: { rowVersion: contract.row_version },
      after: { rowVersion: contract.row_version + 1 },
      metadata: { operationId },
      requireCondition: {
        sql: "EXISTS(SELECT 1 FROM contract WHERE id=? AND status='draft' AND archived_at IS NULL)",
        params: [contract.id],
      },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'contract', id: contract.id, expectedRowVersion: input.rowVersion }],
    });
    statements.unshift(this.db.prepare(statement.sql).bind(...statement.params));
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw error;
    }
    return this.listInstallments(input.contractId, input.now);
  }

  async adjustDueDate(
    input: ServiceBase & {
      installmentId: number;
      dueDate: string;
      reason: string;
      rowVersion: number;
    },
  ) {
    const current = await this.loadMutableInstallment(input.installmentId, input.rowVersion);
    const update = this.db
      .prepare(
        `UPDATE payment_installment SET due_date = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(input.dueDate, input.now, current.id, input.rowVersion);
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'payment_plan.adjust_due',
      entityType: 'payment_installment',
      entityId: current.id,
      before: installmentSnapshot(current),
      after: installmentStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN payment_installment i ON i.id = ?',
        params: [current.id],
      },
    });
    await runGuardedBatch(this.db, [update, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.getInstallment(current.id, input.now);
  }

  async cancelInstallment(
    input: ServiceBase & { installmentId: number; rowVersion: number; reason: string },
  ) {
    const current = await this.loadMutableInstallment(input.installmentId, input.rowVersion);
    if (current.cancelled_at !== null) {
      throw new AppError(
        'INSTALLMENT_STATUS_CONFLICT',
        '这一期已经取消，不能再操作。如需继续，请先恢复这一期。',
      );
    }
    const received = await this.repo().effectiveReceived(current.id);
    if (received > 0) {
      throw new AppError(
        'INSTALLMENT_HAS_RECEIPTS',
        '这一期已经有到款记录，不能取消。如需调整，请先冲掉到款。',
      );
    }
    await this.assertSignedPlanTotal(current.contract_id, -current.amount_cents);
    await this.applyCancel(
      current.id,
      input.actor.id,
      input.reason,
      input.now,
      input.rowVersion,
      input.requestId,
      input.ipHash,
    );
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
        '取消或恢复后，未取消各期金额合计必须仍等于合同金额。请调整其他期次后再试。',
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
    // Gate the audit (and therefore the whole batch) on both the expected
    // row_version and "no effective receipts yet", so a receipt registered in
    // the read→write window rolls the cancellation back instead of cancelling
    // an installment that now has money against it.
    const audit = guardedAuditStatement({
      accountId: actorId,
      action: 'payment_plan.cancel_installment',
      entityType: 'payment_installment',
      entityId: id,
      before: installmentStoredSnapshot(),
      after: installmentStoredSnapshot({
        cancelledAt: { sql: '?', params: [now] },
        cancelledByAccountId: { sql: '?', params: [actorId] },
        cancelReason: { sql: '?', params: [reason] },
        updatedAt: { sql: '?', params: [now] },
        rowVersion: { sql: 'i.row_version+1' },
      }),
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN payment_installment i ON i.id=?',
        params: [id],
      },
      reason,
      requestId,
      ipHash,
      createdAt: now,
      guards: [{ table: 'payment_installment', id, expectedRowVersion: rowVersion }],
      requireCondition: {
        sql: `i.cancelled_at IS NULL AND EXISTS(SELECT 1 FROM contract c WHERE c.id=i.contract_id AND (c.status IN ('draft','cancelled') OR (SELECT COALESCE(SUM(amount_cents),0) FROM payment_installment WHERE contract_id=c.id AND cancelled_at IS NULL)-i.amount_cents=${CONTRACT_RECEIVABLE_TARGET_SQL})) AND COALESCE((SELECT SUM(r.amount_cents) FROM payment_receipt r
          WHERE r.payment_installment_id = ? AND ${EFFECTIVE_RECEIPT_WHERE_CLAUSE}), 0) = 0`,
        params: [id],
      },
    });
    const statements = [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(
          `UPDATE payment_installment SET cancelled_at = ?, cancelled_by_account_id = ?, cancel_reason = ?,
             updated_at = ?, row_version = row_version + 1
           WHERE id = ? AND row_version = ? AND cancelled_at IS NULL`,
        )
        .bind(now, actorId, reason, now, id, rowVersion),
    ];
    try {
      await runGuardedBatch(this.db, statements);
    } catch (error) {
      if (error instanceof AppError && error.code === 'STALE_WRITE') {
        const received = await this.repo().effectiveReceived(id);
        if (received > 0) {
          throw new AppError(
            'INSTALLMENT_HAS_RECEIPTS',
            '这一期已经有到款记录，不能取消。如需调整，请先冲掉到款。',
          );
        }
      }
      throw error;
    }
  }

  async restoreInstallment(input: ServiceBase & { installmentId: number; rowVersion: number }) {
    if (
      await this.db
        .prepare(
          "SELECT 1 FROM audit_log WHERE entity_type='payment_installment' AND entity_id=? AND action='payment_installment.undo_contract_sign' LIMIT 1",
        )
        .bind(input.installmentId)
        .first()
    )
      throw new AppError(
        'INSTALLMENT_STATUS_CONFLICT',
        '该期计划已随合同签署撤销，请重新签署或新建计划，不能单独恢复。',
      );
    const repo = this.repo();
    const current = await repo.findInstallment(input.installmentId);
    if (!current) throw new AppError('NOT_FOUND', '找不到这一期回款计划，请刷新合同后再试');
    if (current.cancelled_at === null) {
      throw new AppError(
        'INSTALLMENT_STATUS_CONFLICT',
        '这一期没有取消，不用恢复。请刷新后查看当前计划。',
      );
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    await this.assertSignedPlanTotal(current.contract_id, current.amount_cents);
    const update = this.db
      .prepare(
        `UPDATE payment_installment SET cancelled_at = NULL, cancelled_by_account_id = NULL, cancel_reason = NULL,
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ? AND cancelled_at IS NOT NULL
         AND NOT EXISTS(SELECT 1 FROM audit_log WHERE entity_type='payment_installment' AND entity_id=payment_installment.id AND action='payment_installment.undo_contract_sign')`,
      )
      .bind(input.now, current.id, input.rowVersion);
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'payment_plan.restore_installment',
      entityType: 'payment_installment',
      entityId: current.id,
      before: installmentSnapshot(current),
      after: installmentStoredSnapshot(),
      reason: null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: {
        sql: `changes()=1 AND EXISTS(SELECT 1 FROM contract c WHERE c.id=i.contract_id AND (c.status IN ('draft','cancelled') OR (SELECT COALESCE(SUM(amount_cents),0) FROM payment_installment WHERE contract_id=c.id AND cancelled_at IS NULL)=${CONTRACT_RECEIVABLE_TARGET_SQL}))`,
        params: [],
      },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN payment_installment i ON i.id = ?',
        params: [current.id],
      },
    });
    await runGuardedBatch(this.db, [update, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.getInstallment(current.id, input.now);
  }

  private async loadMutableInstallment(id: number, rowVersion: number): Promise<InstallmentRow> {
    const current = await this.repo().findInstallment(id);
    if (!current) throw new AppError('NOT_FOUND', '找不到这一期回款计划，请刷新合同后再试');
    if (current.row_version !== rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    return current;
  }

  async getInstallment(id: number, nowIso: string) {
    const repo = this.repo();
    const row = await repo.findInstallment(id);
    if (!row) throw new AppError('NOT_FOUND', '找不到这一期回款计划，请刷新合同后再试');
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
  async registerReceipt(
    input: ServiceBase & {
      installmentId: number;
      receivedDate?: string;
      amountCents: number;
      method?: string;
      referenceNo?: string | null;
      remark?: string | null;
      idempotencyKey: string;
    },
  ) {
    const repo = this.repo();
    const current = await repo.findInstallment(input.installmentId);
    if (!current) throw new AppError('NOT_FOUND', '找不到这一期回款计划，请刷新合同后再试');
    if (current.cancelled_at !== null) {
      throw new AppError(
        'INSTALLMENT_STATUS_CONFLICT',
        '这一期已经取消，不能登记到款。请先恢复这一期，或换一期登记。',
      );
    }
    const today = shanghaiToday(input.now);
    const receivedDate = input.receivedDate ?? today;
    const amountCents = input.amountCents;
    const method = input.method ?? 'bank_transfer';
    const referenceNo = input.referenceNo ?? null;
    const remark = input.remark ?? null;
    const requestPayload = { receivedDate, amountCents, method, referenceNo, remark };
    if (receivedDate > today) {
      throw new AppError('PAYMENT_FUTURE_DATE_INVALID', '到款日期不能选今天之后，请改成今天或更早');
    }
    const existing = await repo.findReceiptByIdempotencyKey(current.id, input.idempotencyKey);
    if (existing) {
      if (!matchesReceiptRequest(existing, requestPayload)) {
        throw new AppError(
          'PAYMENT_IDEMPOTENCY_CONFLICT',
          '这次登记和刚才那次内容不一致，请刷新后再登记',
        );
      }
      return toPublicReceipt(existing);
    }
    const [effectiveBefore, contractPaymentState] = await Promise.all([
      repo.effectiveReceived(current.id),
      this.db
        .prepare(
          `SELECT c.amount_cents, ${EFFECTIVE_CONTRACT_RECEIVED_SQL} AS received_cents
           FROM contract c WHERE c.id = ?`,
        )
        .bind(current.contract_id)
        .first<{ amount_cents: number; received_cents: number }>(),
    ]);
    if (effectiveBefore + amountCents > current.amount_cents) {
      throw new AppError(
        'PAYMENT_OVER_RECEIPT',
        `这一期到款会超标（已收 ${formatYuan(effectiveBefore)}，本次 ${formatYuan(amountCents)}，上限 ${formatYuan(current.amount_cents)}）。请改小金额，或换一期登记。`,
      );
    }
    if (
      contractPaymentState &&
      contractPaymentState.received_cents + amountCents >
        contractReceivableTargetCents(contractPaymentState)
    ) {
      throw new AppError(
        'PAYMENT_OVER_RECEIPT',
        `本次到款会超过合同金额 ${formatYuan(contractReceivableTargetCents(contractPaymentState))} 元，请核对金额。`,
      );
    }
    const insert = this.db
      .prepare(
        `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method,
           reference_no, remark, idempotency_key, created_by_account_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        current.id,
        receivedDate,
        amountCents,
        method,
        referenceNo,
        remark,
        input.idempotencyKey,
        input.actor.id,
        input.now,
      );
    // The in-batch guard recomputes headroom AND re-checks that the installment
    // is still active, so neither a concurrent overshoot nor a concurrent
    // cancellation can be committed under a receipt.
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'payment_receipt.create',
      entityType: 'payment_receipt',
      entityId: { sql: 'r.id', params: [] },
      after: receiptStoredSnapshot(),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: {
        idempotency: {
          key: input.idempotencyKey,
          scope: `payment_installment:${current.id}`,
          inputDigest: await auditInputDigest(requestPayload),
        },
      },
      guards: [],
      requireCondition: {
        sql: `changes() = 1 AND COALESCE((SELECT SUM(r.amount_cents) FROM payment_receipt r WHERE r.payment_installment_id = ? AND ${EFFECTIVE_RECEIPT_WHERE_CLAUSE}), 0) <= ?
          AND EXISTS (SELECT 1 FROM payment_installment WHERE id = ? AND cancelled_at IS NULL)
          AND (SELECT ${EFFECTIVE_CONTRACT_RECEIVED_SQL} <= ${CONTRACT_RECEIVABLE_TARGET_SQL} FROM contract c WHERE c.id = ?)`,
        params: [current.id, current.amount_cents, current.id, current.contract_id],
      },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN payment_receipt r ON r.id = last_insert_rowid() LEFT JOIN payment_installment i ON i.id = r.payment_installment_id',
        params: [],
      },
    });
    const guard = this.db.prepare(audit.sql).bind(...audit.params);
    try {
      await this.db.batch([insert, guard]);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        const fresh = await repo.findInstallment(current.id);
        if (fresh && fresh.cancelled_at !== null) {
          throw new AppError(
            'INSTALLMENT_STATUS_CONFLICT',
            '这一期已经取消，不能登记到款。请先恢复这一期，或换一期登记。',
          );
        }
        throw new AppError(
          'PAYMENT_OVER_RECEIPT',
          '这一期到款已经记满，或别人刚登记过。请刷新后查看，再决定要不要继续登记。',
        );
      }
      if (isUniqueConstraintFailure(error, 'idempotency_key')) {
        const replay = await repo.findReceiptByIdempotencyKey(current.id, input.idempotencyKey);
        if (replay && matchesReceiptRequest(replay, requestPayload)) {
          return toPublicReceipt(replay);
        }
        throw new AppError(
          'PAYMENT_IDEMPOTENCY_CONFLICT',
          '这次登记和刚才那次内容不一致，请刷新后再登记',
        );
      }
      throw error;
    }
    const receiptRow = await repo.findReceiptByIdempotencyKey(current.id, input.idempotencyKey);
    return toPublicReceipt(receiptRow!);
  }

  async receiptChangeBlockers(receiptId: number) {
    const receipt = await this.repo().findReceipt(receiptId);
    if (!receipt) throw new AppError('NOT_FOUND', '找不到这笔到款，请刷新后再试');
    const state = await this.db
      .prepare(
        `SELECT c.id,c.status,c.archived_at,
      ${RECEIPT_MUTABLE_CONTRACT_SQL} AS mutable
      FROM payment_receipt r JOIN payment_installment i ON i.id=r.payment_installment_id
      JOIN contract c ON c.id=i.contract_id WHERE r.id=?`,
      )
      .bind(receiptId)
      .first<{ id: number; status: string; archived_at: string | null; mutable: number }>();
    if (!state) throw new AppError('NOT_FOUND', '找不到这笔到款所属的合同');
    const blockers: Array<{ code: ErrorCode; message: string }> = [];
    if (receipt.reversal_of_receipt_id !== null)
      blockers.push({
        code: 'PAYMENT_REVERSAL_INVALID',
        message: '这是冲正记录，不能再作废或冲正；如需补款请重新登记到款。',
      });
    if (receipt.voided_at !== null)
      blockers.push({
        code: 'PAYMENT_RECEIPT_ALREADY_VOIDED',
        message: '这笔到款已经作废，请刷新后查看。',
      });
    if (await this.repo().hasActiveReversal(receiptId))
      blockers.push({
        code: 'PAYMENT_REVERSAL_DUPLICATE',
        message: '这笔到款已有有效冲正，不能再作废或冲正。',
      });
    if (!state.mutable)
      blockers.push({
        code: 'CONTRACT_TERMINAL_EDIT_FORBIDDEN',
        message: state.archived_at
          ? '合同已归档，请先恢复归档后重新检查。'
          : state.status === 'completed'
            ? '合同已经完成，请先撤销当前合同完成操作后重新检查到款。'
            : '合同当前状态不允许变更到款。',
      });
    return { receipt, contractId: state.id, blockers };
  }

  async voidReceipt(
    input: ServiceBase & {
      receiptId: number;
      reason: string;
      undo?: {
        sourceId: number;
        sourceOperationId: string;
        sourceBefore: string | null;
        sourceAfter: string;
        rowVersion: number;
        idempotencyKey: string;
        inputDigest: string;
      };
    },
  ) {
    const { receipt, contractId, blockers } = await this.receiptChangeBlockers(input.receiptId);
    if (blockers.length)
      throw new AppError(
        blockers[0]!.code === 'PAYMENT_REVERSAL_DUPLICATE'
          ? 'PAYMENT_REVERSAL_INVALID'
          : blockers[0]!.code,
        blockers.map((b) => b.message).join('；'),
      );
    const undo = input.undo;
    const undoCondition = undo
      ? `AND EXISTS(SELECT 1 FROM account WHERE id=? AND is_admin=1 AND is_active=1)
      AND EXISTS(SELECT 1 FROM payment_installment i JOIN contract c ON c.id=i.contract_id WHERE i.id=r.payment_installment_id AND c.row_version=?)
      AND EXISTS(SELECT 1 FROM audit_log WHERE id=? AND action='payment_receipt.create' AND entity_type='payment_receipt'
        AND entity_id=r.id AND before_json IS ? AND after_json=?
        AND account_id=json_extract(after_json,'$._audit.actor.accountId')
        AND request_id=json_extract(after_json,'$._audit.requestId')
        AND r.payment_installment_id=json_extract(after_json,'$.paymentInstallmentId')
        AND r.received_date=json_extract(after_json,'$.receivedDate') AND r.amount_cents=json_extract(after_json,'$.amountCents')
        AND r.method=json_extract(after_json,'$.method') AND r.reference_no IS json_extract(after_json,'$.referenceNo')
        AND r.remark IS json_extract(after_json,'$.remark') AND r.created_at=json_extract(after_json,'$.createdAt')
        AND EXISTS(SELECT 1 FROM payment_installment i WHERE i.id=r.payment_installment_id AND i.contract_id=json_extract(after_json,'$.contractId')))
      AND NOT EXISTS(SELECT 1 FROM audit_log WHERE action='payment_receipt.void' AND json_valid(after_json)
        AND json_extract(after_json,'$._audit.idempotency.scope')='payment_receipt.void'
        AND json_extract(after_json,'$._audit.idempotency.key')=?)`
      : '';
    const update = this.db
      .prepare(
        `UPDATE payment_receipt AS r SET voided_at = ?, voided_by_account_id = ?, void_reason = ?
         WHERE r.id = ? AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
           AND ${RECEIPT_MUTABLE_CONTRACT_SQL}
           AND NOT EXISTS (
             SELECT 1 FROM payment_receipt rev
             WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
           ) ${undoCondition}`,
      )
      .bind(
        input.now,
        input.actor.id,
        input.reason.trim(),
        receipt.id,
        ...(undo
          ? [
              input.actor.id,
              undo.rowVersion,
              undo.sourceId,
              undo.sourceBefore,
              undo.sourceAfter,
              undo.idempotencyKey,
            ]
          : []),
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'payment_receipt.void',
      entityType: 'payment_receipt',
      entityId: receipt.id,
      before: { ...toPublicReceipt(receipt), contractId },
      after: receiptStoredSnapshot(),
      reason: input.reason,
      ...(undo
        ? {
            metadata: {
              sourceAuditLogId: undo.sourceId,
              sourceOperationId: undo.sourceOperationId,
              sourceAction: 'payment_receipt.create',
              idempotency: {
                key: undo.idempotencyKey,
                scope: 'payment_receipt.void',
                inputDigest: undo.inputDigest,
              },
            },
          }
        : {}),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN payment_receipt r ON r.id = ? LEFT JOIN payment_installment i ON i.id = r.payment_installment_id',
        params: [receipt.id],
      },
    });
    const guardAudit = this.db.prepare(audit.sql).bind(...audit.params);
    try {
      await this.db.batch([update, guardAudit]);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw error;
    }
    return this.listReceipts(receipt.payment_installment_id, input.now);
  }

  async reverseReceipt(
    input: ServiceBase & {
      receiptId: number;
      receivedDate: string;
      reason: string;
    },
  ) {
    const { receipt: original, blockers } = await this.receiptChangeBlockers(input.receiptId);
    if (blockers.length)
      throw new AppError(
        blockers[0]!.code === 'PAYMENT_RECEIPT_ALREADY_VOIDED'
          ? 'PAYMENT_RECEIPT_IMMUTABLE'
          : blockers[0]!.code,
        blockers.map((b) => b.message).join('；'),
      );
    const today = shanghaiToday(input.now);
    if (input.receivedDate > today) {
      throw new AppError('PAYMENT_FUTURE_DATE_INVALID', '冲正日期不能选今天之后，请改成今天或更早');
    }
    const reversalInsert = this.db
      .prepare(
        `INSERT INTO payment_receipt (payment_installment_id, received_date, amount_cents, method,
           reference_no, remark, reversal_of_receipt_id, created_by_account_id, created_at)
         SELECT payment_installment_id, ?, amount_cents, method, reference_no, ?, ?, ?, ?
         FROM payment_receipt r WHERE r.id = ? AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
           AND ${RECEIPT_MUTABLE_CONTRACT_SQL}
           AND NOT EXISTS (SELECT 1 FROM payment_receipt rev WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL)`,
      )
      .bind(
        input.receivedDate,
        `冲正：${input.reason}`,
        original.id,
        input.actor.id,
        input.now,
        original.id,
      );
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'payment_receipt.reverse',
      entityType: 'payment_receipt',
      entityId: { sql: 'r.id', params: [] },
      after: receiptStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: {
        sql: 'FROM (SELECT 1) seed LEFT JOIN payment_receipt r ON r.id = last_insert_rowid() LEFT JOIN payment_installment i ON i.id = r.payment_installment_id',
        params: [],
      },
    });
    const explicitAudit = this.db.prepare(audit.sql).bind(...audit.params);
    try {
      await this.db.batch([reversalInsert, explicitAudit]);
    } catch (error) {
      if (
        isGuardedAuditFailure(error) ||
        isUniqueConstraintFailure(error, 'reversal_of_receipt_id')
      ) {
        throw new AppError(
          'PAYMENT_REVERSAL_DUPLICATE',
          '这笔到款已经冲过或刚被别人改过，请刷新后再试',
        );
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
