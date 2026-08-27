/** Basis points (1/10000); null when previous is zero. */
export function computeDeltaPct(current: number, previous: number): number | null {
  if (previous === 0) {
    return null;
  }
  return Math.round(((current - previous) / previous) * 10_000);
}

export function averageCents(amountCents: number, count: number): number | null {
  if (count === 0) {
    return null;
  }
  return Math.round(amountCents / count);
}
