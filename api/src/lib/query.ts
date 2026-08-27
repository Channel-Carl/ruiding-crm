export function queryInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

export function queryFlag(value: string | undefined): boolean {
  return value === 'true' || value === '1';
}

/** Escape SQL LIKE wildcards; pair with `ESCAPE '\\'` in the statement. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
