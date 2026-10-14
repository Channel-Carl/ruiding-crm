import { AppError } from './errors';

/** contract 别名 c；冻结编号 RD + YYMMDD + 三位序号，以编号年月归属毛利。 */
export const CONTRACT_RECOGNITION_MONTH_SQL =
  "'20' || substr(c.contract_no, 3, 2) || '-' || substr(c.contract_no, 5, 2)";

export function sumProfitAmounts(amounts: number[]): number {
  if (amounts.some((amount) => !Number.isSafeInteger(amount))) {
    throw new AppError('VALIDATION_ERROR', '利润金额超出安全计算范围');
  }
  const total = amounts.reduce((sum, value) => sum + BigInt(value), 0n);
  if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new AppError('VALIDATION_ERROR', '利润金额合计超出安全计算范围');
  }
  return Number(total);
}
