/**
 * Formats an amount in cents (分) to a Chinese yuan string.
 */
export function yuan(cents: number): string {
  return (cents / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
