import type {
  MonthlyExpense,
  MonthlyExpenseInput,
  MonthlyProfit,
  MonthlyProfitDecomposition,
} from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export function getMonthlyProfit(month: string, page = 1, q = '', pageSize = 20, signal?: AbortSignal) {
  return apiRequest<MonthlyProfit>(
    `/api/v1/monthly-profit${buildQuery({ month, page, pageSize, q })}`,
    { signal },
  );
}

export function saveMonthlyExpense(month: string, values: MonthlyExpenseInput) {
  return apiRequest<MonthlyExpense>(
    `/api/v1/monthly-profit/${encodeURIComponent(month)}/expenses`,
    {
      method: 'PUT',
      body: JSON.stringify(values),
    },
  );
}

export function getMonthlyProfitDecomposition(month: string) {
  return apiRequest<MonthlyProfitDecomposition>(
    `/api/v1/monthly-profit/decomposition${buildQuery({ month })}`,
  );
}
