import type { MonthlyExpense, MonthlyExpenseInput, MonthlyProfit } from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export function getMonthlyProfit(month: string, page = 1) {
  return apiRequest<MonthlyProfit>(
    `/api/v1/monthly-profit${buildQuery({ month, page, pageSize: 20 })}`,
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
