import type {
  MonthlyExpense,
  MonthlyExpenseInput,
  MonthlyProfit,
  MonthlyProfitContract,
} from '@ruiding/shared';
import {
  MonthlyProfitRepository,
  type MonthlyExpenseRow,
} from '../../db/repositories/monthly-profit.repository';
import { sumProfitAmounts } from '../../lib/profit-math';
import { ContractMarginService } from './contract-margin.service';

function toPublicExpense(row: MonthlyExpenseRow): MonthlyExpense {
  return {
    expenseMonth: row.expense_month,
    outboundFreightCents: row.outbound_freight_cents,
    laborCents: row.labor_cents,
    rentCents: row.rent_cents,
    otherCents: row.other_cents,
    remark: row.remark,
    status: row.status,
    updatedAt: row.updated_at,
    rowVersion: row.row_version,
  };
}

export class MonthlyProfitService {
  constructor(private readonly db: D1Database) {}

  async get(input: { month: string; page: number; pageSize: number }): Promise<MonthlyProfit> {
    const repo = new MonthlyProfitRepository(this.db);
    const [expenseRow, candidates] = await Promise.all([
      repo.expense(input.month),
      repo.contracts(input.month),
    ]);
    const marginService = new ContractMarginService(this.db);
    const contracts: MonthlyProfitContract[] = [];
    // 限制并行数据库请求；同一计算服务用于合同页与月报。
    for (let start = 0; start < candidates.length; start += 5) {
      const group = await Promise.all(
        candidates.slice(start, start + 5).map(async (row) => ({
          id: row.id,
          contractNo: row.contract_no,
          title: row.title,
          lastShippedDate: row.last_shipped_date,
          ...(await marginService.get(row.id)),
        })),
      );
      contracts.push(
        ...group.filter(
          (row) =>
            row.fullyShipped &&
            row.status !== 'cancelled' &&
            (row.recognitionMonth === input.month || row.recognitionMonth === null),
        ),
      );
    }
    const pendingCostCount = contracts.filter((row) => row.marginCents === null).length;
    const knownMarginCents = sumProfitAmounts(
      contracts.flatMap((row) => (row.marginCents === null ? [] : [row.marginCents])),
    );
    const marginCents = pendingCostCount ? null : knownMarginCents;
    const expense = expenseRow ? toPublicExpense(expenseRow) : null;
    const amounts = expense
      ? [expense.outboundFreightCents, expense.laborCents, expense.rentCents, expense.otherCents]
      : [];
    const expenseCents =
      amounts.length === 4 && amounts.every((value) => value !== null)
        ? sumProfitAmounts(amounts as number[])
        : null;
    return {
      month: input.month,
      expense,
      summary: {
        contractCount: contracts.length,
        pendingCostCount,
        actualAmountCents: sumProfitAmounts(contracts.map((row) => row.actualAmountCents)),
        knownMarginCents,
        marginCents,
        expenseCents,
        profitCents:
          marginCents !== null && expenseCents !== null && expense?.status === 'confirmed'
            ? sumProfitAmounts([marginCents, -expenseCents])
            : null,
      },
      items: contracts.slice((input.page - 1) * input.pageSize, input.page * input.pageSize),
      total: contracts.length,
      page: input.page,
      pageSize: input.pageSize,
    };
  }

  async saveExpense(input: {
    month: string;
    values: MonthlyExpenseInput;
    actorId: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }): Promise<MonthlyExpense> {
    // 即使各项在安全范围内，总额也必须可安全计算。
    sumProfitAmounts(
      [
        input.values.outboundFreightCents,
        input.values.laborCents,
        input.values.rentCents,
        input.values.otherCents,
      ].filter((value): value is number => value !== null),
    );
    await new MonthlyProfitRepository(this.db).saveExpense(input);
    return {
      ...input.values,
      expenseMonth: input.month,
      rowVersion: input.values.rowVersion + 1,
      updatedAt: input.now,
    };
  }
}
