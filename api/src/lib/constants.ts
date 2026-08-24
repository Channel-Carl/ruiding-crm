export const SESSION_COOKIE_NAME = '__Host-rd_session';
export const PASSWORD_ALGORITHM = 'pbkdf2-sha256' as const;
export const PASSWORD_ITERATIONS = 100_000;
export const PASSWORD_KEYLEN = 32;
export const SESSION_TTL_DAYS = 7;
export const SESSION_ABSOLUTE_DAYS = 30;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_COOLDOWN_MS = 15 * 60 * 1000;

export function addUtcDays(isoNow: string, days: number): string {
  const date = new Date(isoNow);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

export function nowUtc(): string {
  return new Date().toISOString();
}
