import type { MonthlyExpenseInput } from '@ruiding/shared';
import { contractNumberMonthRange } from '../../lib/contract-month-range';
import { AppError } from '../../lib/errors';
import { guardedAuditStatement } from '../transaction/audit-and-settings';
import { runGuardedBatch } from '../transaction/guarded-batch';

export interface MonthlyExpenseRow {
  expense_month: string;
  outbound_freight_cents: number | null;
  labor_cents: number | null;
  rent_cents: number | null;
  other_cents: number | null;
  remark: string | null;
  status: 'draft' | 'confirmed';
  updated_at: string;
  row_version: number;
}

export class MonthlyProfitRepository {
  constructor(private readonly db: D1Database) {}

  expense(month: string) {
    return this.db
      .prepare('SELECT * FROM monthly_operating_expense WHERE expense_month = ?')
      .bind(month)
      .first<MonthlyExpenseRow>();
  }

  async expenses(startMonth: string, endMonth: string) {
    const rows = await this.db
      .prepare('SELECT * FROM monthly_operating_expense WHERE expense_month BETWEEN ? AND ?')
      .bind(startMonth, endMonth)
      .all<MonthlyExpenseRow>();
    return rows.results;
  }

  async historyStartMonth(): Promise<string | null> {
    const row = await this.db
      .prepare(
        `SELECT MIN(substr(contract_no, 3, 4)) AS first_month FROM contract WHERE status IN ('signed', 'performing', 'completed')`,
      )
      .first<{ first_month: string | null }>();
    return row?.first_month
      ? `20${row.first_month.slice(0, 2)}-${row.first_month.slice(2, 4)}`
      : null;
  }

  async contracts(startMonth: string, endMonth: string) {
    const range = contractNumberMonthRange(startMonth, endMonth);
    const rows = await this.db
      .prepare(
        `
      SELECT c.id, c.contract_no, c.title
      FROM contract c
      WHERE c.status IN ('signed', 'performing', 'completed')
        AND c.contract_no BETWEEN ? AND ?
      ORDER BY c.contract_no DESC, c.id DESC
    `,
      )
      .bind(range.start, range.end)
      .all<{ id: number; contract_no: string; title: string }>();
    return rows.results;
  }

  async saveExpense(input: {
    month: string;
    values: MonthlyExpenseInput;
    actorId: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const before = await this.expense(input.month);
    const values = input.values;
    if ((before?.row_version ?? 0) !== values.rowVersion) {
      throw new AppError('STALE_WRITE', '本月费用已被修改，请刷新后再保存');
    }
    const fields = [
      values.outboundFreightCents,
      values.laborCents,
      values.rentCents,
      values.otherCents,
      values.remark,
      values.status,
      input.actorId,
      input.now,
    ];
    const write =
      values.rowVersion === 0
        ? this.db
            .prepare(
              `INSERT INTO monthly_operating_expense (
          outbound_freight_cents,labor_cents,rent_cents,other_cents,remark,status,
          updated_by_account_id,updated_at,expense_month,created_by_account_id,created_at,row_version
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT(expense_month) DO NOTHING`,
            )
            .bind(...fields, input.month, input.actorId, input.now)
        : this.db
            .prepare(
              `UPDATE monthly_operating_expense SET
          outbound_freight_cents=?,labor_cents=?,rent_cents=?,other_cents=?,remark=?,status=?,
          updated_by_account_id=?,updated_at=?,row_version=row_version+1
        WHERE expense_month=? AND row_version=?`,
            )
            .bind(...fields, input.month, values.rowVersion);
    // changes() 必须紧跟被保护的写入；版本冲突使审计 NOT NULL 约束失败，整批回滚。
    const audit = guardedAuditStatement({
      accountId: input.actorId,
      action: 'monthly_expense.save',
      entityType: 'monthly_operating_expense',
      entityId: Number(input.month.replace('-', '')),
      before: before
        ? {
            month: before.expense_month,
            outboundFreightCents: before.outbound_freight_cents,
            laborCents: before.labor_cents,
            rentCents: before.rent_cents,
            otherCents: before.other_cents,
            remark: before.remark,
            status: before.status,
            rowVersion: before.row_version,
          }
        : undefined,
      after: { month: input.month, ...values, rowVersion: values.rowVersion + 1 },
      reason: values.status === 'confirmed' ? '确认当月经营费用' : '保存当月经营费用草稿',
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
    });
    await runGuardedBatch(
      this.db,
      [write, this.db.prepare(audit.sql).bind(...audit.params)],
      '本月费用已被修改，请刷新后再保存',
    );
  }
}
