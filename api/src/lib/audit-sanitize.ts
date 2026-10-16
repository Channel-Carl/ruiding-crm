const SENSITIVE_KEY =
  /(password|salt|hash|token|cookie|bootstrap|phone|email|wechat|private.?key|secret|contact.?snapshot|signature|fingerprint|idempotency.?key)/i;

export function sanitizeAuditValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditValue(item));
  }
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(key)) {
        continue;
      }
      result[key] = sanitizeAuditValue(nested);
    }
    return result;
  }
  return value;
}

export function toAuditJson(value: unknown): string | null {
  if (value === undefined) {
    return null;
  }
  return JSON.stringify(sanitizeAuditValue(value));
}
