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

export function money(cents: number, options: AmountFormatOptions = {}): string {
  return yuan(cents, options);
}
