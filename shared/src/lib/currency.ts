import { z } from 'zod';

export const SUPPORTED_CURRENCIES = [
  'CNY',
  'USD',
  'EUR',
  'JPY',
  'GBP',
  'CHF',
  'HKD',
  'AUD',
  'CAD',
  'SGD',
] as const;

export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];

export const currencyCodeSchema = z.enum(SUPPORTED_CURRENCIES);

export interface CurrencyConfig {
  code: CurrencyCode;
  symbol: string;
  name: string;
  decimals: number;
}

export const CURRENCY_CONFIG: Record<CurrencyCode, CurrencyConfig> = {
  CNY: { code: 'CNY', symbol: '¥', name: '人民币', decimals: 2 },
  USD: { code: 'USD', symbol: '$', name: '美元', decimals: 2 },
  EUR: { code: 'EUR', symbol: '€', name: '欧元', decimals: 2 },
  JPY: { code: 'JPY', symbol: '円', name: '日元', decimals: 0 },
  GBP: { code: 'GBP', symbol: '£', name: '英镑', decimals: 2 },
  CHF: { code: 'CHF', symbol: 'CHF', name: '瑞士法郎', decimals: 2 },
  HKD: { code: 'HKD', symbol: 'HK$', name: '港币', decimals: 2 },
  AUD: { code: 'AUD', symbol: 'A$', name: '澳大利亚元', decimals: 2 },
  CAD: { code: 'CAD', symbol: 'C$', name: '加拿大元', decimals: 2 },
  SGD: { code: 'SGD', symbol: 'S$', name: '新加坡元', decimals: 2 },
};

/**
 * 汇率定点基准为 10^8 (100,000,000)
 * 1.00000000 = 100_000_000n
 */
export const EXCHANGE_RATE_BASE = 100_000_000n;

function assertSafeInteger(value: bigint, message: string): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(message);
  }
  return Number(value);
}

/**
 * Parse a non-negative amount entered in major currency units into the
 * currency's smallest unit. String input is deliberate: converting through a
 * JS floating-point number can silently change large or high-precision values.
 */
export function parseCurrencyAmount(value: string, currency: CurrencyCode): number {
  const normalized = value.trim();
  const decimals = CURRENCY_CONFIG[currency].decimals;
  const pattern = decimals === 0
    ? /^(?:0|[1-9]\d*)$/
    : new RegExp(`^(?:0|[1-9]\\d*)(?:\\.\\d{1,${decimals}})?$`);
  if (!pattern.test(normalized)) {
    throw new Error(`${currency} 金额最多允许 ${decimals} 位小数`);
  }

  const [integerPart = '0', fractionalPart = ''] = normalized.split('.');
  const scale = 10n ** BigInt(decimals);
  const minorUnits = BigInt(integerPart) * scale
    + BigInt(fractionalPart.padEnd(decimals, '0') || '0');
  return assertSafeInteger(minorUnits, '金额超出系统可安全处理范围');
}

/** Parse a positive decimal exchange rate into the frozen 10^8 fixed-point representation. */
export function parseExchangeRate(value: string): number {
  const normalized = value.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,8})?$/.test(normalized)) {
    throw new Error('汇率必须是最多 8 位小数的正数');
  }
  const [integerPart = '0', fractionalPart = ''] = normalized.split('.');
  const fixed = BigInt(integerPart) * EXCHANGE_RATE_BASE
    + BigInt(fractionalPart.padEnd(8, '0') || '0');
  if (fixed <= 0n) {
    throw new Error('汇率必须大于 0');
  }
  return assertSafeInteger(fixed, '汇率超出系统可安全处理范围');
}

export function formatExchangeRate(rateFixed8: number | bigint): string {
  const rate = BigInt(rateFixed8);
  if (rate <= 0n) {
    throw new Error('汇率定点值必须为正整数');
  }
  const integerPart = rate / EXCHANGE_RATE_BASE;
  const fraction = (rate % EXCHANGE_RATE_BASE).toString().padStart(8, '0').replace(/0+$/, '');
  return fraction ? `${integerPart}.${fraction}` : integerPart.toString();
}

/**
 * 汇率折算为目标金额（通常为人民币分）：
 * targetAmount = (originalAmount * exchangeRateFixed8) / EXCHANGE_RATE_BASE
 * 全程使用 BigInt 整数计算，严禁 JS 浮点数相乘
 */
export function convertCurrency(amountUnits: bigint | number, rateFixed8: bigint | number): bigint {
  const amountBig = BigInt(amountUnits);
  const rateBig = BigInt(rateFixed8);
  if (amountBig < 0n || rateBig <= 0n) {
    throw new Error('金额必须非负且汇率必须大于 0');
  }
  return (amountBig * rateBig) / EXCHANGE_RATE_BASE;
}

/**
 * 反向折算或按比例分配
 */
export function divideProportion(totalAmount: bigint | number, numerator: bigint | number, denominator: bigint | number): bigint {
  const total = BigInt(totalAmount);
  const num = BigInt(numerator);
  const den = BigInt(denominator);
  if (den === 0n) {
    throw new Error('分母不能为 0');
  }
  return (total * num) / den;
}

/**
 * 格式化货币原币金额显示
 */
export function formatCurrencyAmount(amountUnits: number | bigint, currency: CurrencyCode = 'CNY'): string {
  const cfg = CURRENCY_CONFIG[currency] || CURRENCY_CONFIG.CNY;
  const num = Number(amountUnits);
  if (cfg.decimals === 0) {
    return `${cfg.symbol}${num.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`;
  }
  const mainUnits = num / Math.pow(10, cfg.decimals);
  return `${cfg.symbol}${mainUnits.toLocaleString('zh-CN', {
    minimumFractionDigits: cfg.decimals,
    maximumFractionDigits: cfg.decimals,
  })}`;
}

export const exchangeRateSchema = z
  .number()
  .int()
  .positive('汇率定点值必须为正整数（1.0 = 100,000,000）');
