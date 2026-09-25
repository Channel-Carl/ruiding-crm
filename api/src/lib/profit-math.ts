import { AppError } from './errors';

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
