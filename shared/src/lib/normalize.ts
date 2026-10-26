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

const COMMON_BRAND_PREFIXES = [
  '中国', '瑞顶', '美国', '德国', '瑞典', '英国', '日本', '法国', '瑞士', '荷兰',
  '澳大利亚', '加拿大', '意大利', '奥地利', '芬兰', '丹麦', '国产', '进口',
  'rd',
];

export function stripBrandPrefix(normalizedBrand: string): string {
  for (const prefix of COMMON_BRAND_PREFIXES) {
    if (normalizedBrand.startsWith(prefix) && normalizedBrand.length > prefix.length) {
      return normalizedBrand.slice(prefix.length);
    }
  }
  return normalizedBrand;
}
