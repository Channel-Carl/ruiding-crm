import { effectiveParameters } from '../stores/business-parameters';
type AmountFormatOptions = {
  precision?: number;
  minimumFractionDigits?: number;
};

/** Shared number formatting for money text and MoneyDisplay's styled parts. */
export function formatAmount(amount: number, options: AmountFormatOptions = {}): string {
  const precision = options.precision ?? 2;
  return amount.toLocaleString('zh-CN', {
    minimumFractionDigits: options.minimumFractionDigits ?? precision,
    maximumFractionDigits: precision,
  });
}

/** Formats an amount in cents (分) to a Chinese yuan string. */
export function yuan(cents: number, options: AmountFormatOptions = {}): string {
  return formatAmount(cents / 100, options);
}

/** Platform display only. Exact yuan() remains available for entry and reconciliation. */
export function amountUnit(): string { return effectiveParameters['display.amount_unit'] === 'wan' ? '万元' : '元'; }
export function displayPrecision(): number { return Number(effectiveParameters['display.decimals']); }
export function formatDisplayedAmount(cents: number, precision = displayPrecision()): string {
 return formatAmount(cents / (effectiveParameters['display.amount_unit'] === 'wan' ? 1_000_000 : 100), { precision });
}
export function money(cents: number): string { return `${formatDisplayedAmount(cents)} ${amountUnit()}`; }
