import type {
  MonthlyExpense,
  MonthlyExpenseInput,
  MonthlyProfit,
  MonthlyProfitContract,
  MonthlyProfitSummary,
  MonthlyProfitDecomposition,
} from '@ruiding/shared';
import { beijingToday } from '@ruiding/shared';
import { monthlyProfitSignals, decomposeMonthlyProfit } from './monthly-profit-analysis';
import { ContractRepository } from '../../db/repositories/contract.repository';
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

function summarize(
  contracts: MonthlyProfitContract[],
  expense: MonthlyExpense | null,
): MonthlyProfitSummary {
  const pendingCostCount = contracts.filter((row) => row.marginCents === null).length;
  const knownMarginCents = sumProfitAmounts(
    contracts.flatMap((row) => (row.marginCents === null ? [] : [row.marginCents])),
  );
  const marginCents = pendingCostCount ? null : knownMarginCents;
  const amounts = expense
    ? [expense.outboundFreightCents, expense.laborCents, expense.rentCents, expense.otherCents]
    : [];
  const expenseCents =
    amounts.length === 4 && amounts.every((value) => value !== null)
      ? sumProfitAmounts(amounts as number[])
      : null;
  return {
    contractCount: contracts.length,
    pendingCostCount,
    actualAmountCents: sumProfitAmounts(contracts.map((row) => row.actualAmountCents)),
    procurementCostCents: pendingCostCount
      ? null
      : sumProfitAmounts(
          contracts.flatMap((row) =>
            row.procurementCostCents === null ? [] : [row.procurementCostCents],
          ),
        ),
    knownMarginCents,
    marginCents,
    expenseCents,
    profitCents:
      marginCents !== null && expenseCents !== null && expense?.status === 'confirmed'
        ? sumProfitAmounts([marginCents, -expenseCents])
        : null,
  };
}

/** 自然月份索引，不受时区及月底日期溢出影响。 */
function recentMonths(month: string, count: number): string[] {
  const [year, ordinal] = month.split('-').map(Number);
  const end = year! * 12 + ordinal! - 1;
  const length = Math.min(count, end - 11);
  return Array.from({ length }, (_, index) => {
    const value = end - length + 1 + index;
    return `${String(Math.floor(value / 12)).padStart(4, '0')}-${String((value % 12) + 1).padStart(2, '0')}`;
  });
}

export class MonthlyProfitService {
  constructor(private readonly db: D1Database) {}

  async get(input: {
    month: string;
    page: number;
    pageSize: number;
    q?: string;
  }): Promise<MonthlyProfit> {
    const repo = new MonthlyProfitRepository(this.db);
    const months = recentMonths(input.month, 7);
    const [expenseRows, candidates, historyStartMonth] = await Promise.all([
      repo.expenses(months[0]!, input.month),
      repo.contracts(months[0]!, input.month),
      repo.historyStartMonth(),
    ]);
    const expenses = new Map(expenseRows.map((row) => [row.expense_month, toPublicExpense(row)]));
    const marginService = new ContractMarginService(this.db);
    const margins = await marginService.getBreakdowns(candidates.map((row) => row.id));
    const contracts: MonthlyProfitContract[] = candidates
      .map((row) => ({
        id: row.id,
        contractNo: row.contract_no,
        title: row.title,
        buyerName: null,
        ...margins.get(row.id)!.margin,
      }))
      .filter((row) => row.status !== 'cancelled');
    const byMonth = new Map(months.map((month) => [month, [] as MonthlyProfitContract[]]));
    for (const contract of contracts) byMonth.get(contract.recognitionMonth!)!.push(contract);
    const currentContracts = byMonth.get(input.month)!;
    const contractRepo = new ContractRepository(this.db);
    // 复用合同列表的买方快照口径，按批读取以遵守 D1 绑定参数数量限制。
    for (let start = 0; start < currentContracts.length; start += 100) {
      const group = currentContracts.slice(start, start + 100);
      const parties = await contractRepo.partyNames(group.map((row) => row.id));
      for (const row of group) row.buyerName = parties.buyerNames.get(row.id) ?? null;
    }
    const expense = expenses.get(input.month) ?? null;
    const trend = months.map((month) => {
      const monthlyExpense = expenses.get(month) ?? null;
      return {
        month,
        expenseStatus: monthlyExpense?.status ?? null,
        summary: summarize(byMonth.get(month)!, monthlyExpense),
      };
    });
    const query = input.q?.trim().toLocaleLowerCase();
    const matches = query
      ? currentContracts.filter((row) =>
          [row.contractNo, row.title, row.buyerName].some((value) =>
            value?.toLocaleLowerCase().includes(query),
          ),
        )
      : currentContracts;
    return {
      month: input.month,
      expense,
      summary: trend[trend.length - 1]!.summary,
      trend: trend.slice(-6),
      signals: monthlyProfitSignals(trend, beijingToday(), historyStartMonth),
      items: matches.slice((input.page - 1) * input.pageSize, input.page * input.pageSize),
      total: matches.length,
      page: input.page,
      pageSize: input.pageSize,
    };
  }

  async exportContracts(month: string) {
    return this.get({ month, page: 1, pageSize: Number.MAX_SAFE_INTEGER });
  }

  async decomposition(month: string): Promise<MonthlyProfitDecomposition> {
    const previousMonth = recentMonths(month, 2)[0]!;
    const candidates = await new MonthlyProfitRepository(this.db).contracts(previousMonth, month);
    const breakdowns = await new ContractMarginService(this.db).getBreakdowns(
      candidates.map((row) => row.id),
    );
    return decomposeMonthlyProfit(month, previousMonth, [...breakdowns.values()], beijingToday());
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
