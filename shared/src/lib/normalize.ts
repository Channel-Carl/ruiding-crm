const PUNCTUATION_PATTERN = /[\s\u3000.,，。、;；:：!！?？"'“”‘’()（）[\]【】<>《》\-_/\\]+/gu;

export function normalizeUsername(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase();
}

export function normalizeName(value: string): string {
  return value.normalize('NFKC').replace(PUNCTUATION_PATTERN, '').toLowerCase();
}

export function normalizePhone(value: string): string {
  const trimmed = value.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/[^\d]/g, '');
  return hasPlus ? `+${digits}` : digits;
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizeProductPart(value: string): string {
  return value.normalize('NFKC').replace(PUNCTUATION_PATTERN, '').toLowerCase();
}
