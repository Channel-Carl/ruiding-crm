import { describe, expect, it } from 'vitest';
import {
  convertCurrency,
  divideProportion,
  formatCurrencyAmount,
  SUPPORTED_CURRENCIES,
  EXCHANGE_RATE_BASE,
  CURRENCY_CONFIG,
  formatExchangeRate,
  parseCurrencyAmount,
  parseExchangeRate,
} from '@ruiding/shared';

describe('currency and exchange rate utility', () => {
  it('contains all 10 supported currencies with CNY default', () => {
    expect(SUPPORTED_CURRENCIES).toHaveLength(10);
    expect(SUPPORTED_CURRENCIES).toContain('CNY');
    expect(SUPPORTED_CURRENCIES).toContain('USD');
    expect(SUPPORTED_CURRENCIES).toContain('EUR');
    expect(SUPPORTED_CURRENCIES).toContain('JPY');
  });

  it('verifies JPY has 0 decimals and CNY/USD/EUR have 2 decimals', () => {
    expect(CURRENCY_CONFIG.JPY.decimals).toBe(0);
    expect(CURRENCY_CONFIG.CNY.decimals).toBe(2);
    expect(CURRENCY_CONFIG.USD.decimals).toBe(2);
  });

  it('calculates BigInt exchange rate conversions without floating point errors', () => {
    // 100 USD (10000 cents), rate = 7.12345678 (712_345_678n)
    // expected = (10000 * 712_345_678) / 100_000_000 = 71234.5678 -> 71234 cents (712.34 CNY)
    const rate = 712_345_678n;
    const usdCents = 10000n;
    const cnyCents = convertCurrency(usdCents, rate);
    expect(cnyCents).toBe(71234n);
  });

  it('correctly handles 1:1 rate (100,000,000n)', () => {
    const rate = EXCHANGE_RATE_BASE;
    const cnyCents = 500000n;
    expect(convertCurrency(cnyCents, rate)).toBe(500000n);
  });

  it('calculates proportional allocations with divideProportion', () => {
    const totalFee = 10000n; // 100.00 CNY fee
    const itemCost = 3000n;
    const totalCost = 9000n;
    // 10000 * 3000 / 9000 = 3333n
    expect(divideProportion(totalFee, itemCost, totalCost)).toBe(3333n);
  });

  it('formats amounts according to currency decimal rules', () => {
    expect(formatCurrencyAmount(123456, 'CNY')).toBe('¥1,234.56');
    expect(formatCurrencyAmount(50000, 'JPY')).toBe('円50,000');
    expect(formatCurrencyAmount(9999, 'USD')).toBe('$99.99');
  });

  it('parses original-currency amounts without passing through floating point', () => {
    expect(parseCurrencyAmount('1234.56', 'USD')).toBe(123456);
    expect(parseCurrencyAmount('50000', 'JPY')).toBe(50000);
    expect(() => parseCurrencyAmount('50000.01', 'JPY')).toThrow('最多允许 0 位小数');
    expect(() => parseCurrencyAmount('1.001', 'CNY')).toThrow('最多允许 2 位小数');
  });

  it('parses and formats exchange rates as fixed-8 integers', () => {
    expect(parseExchangeRate('7.12345678')).toBe(712345678);
    expect(parseExchangeRate('1')).toBe(100000000);
    expect(formatExchangeRate(712345678)).toBe('7.12345678');
    expect(() => parseExchangeRate('7.123456789')).toThrow('最多 8 位小数');
    expect(() => parseExchangeRate('0')).toThrow('必须大于 0');
  });
});
