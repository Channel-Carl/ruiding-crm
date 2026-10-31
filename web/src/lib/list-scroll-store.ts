export type ListScrollPosition = {
  hostScrollTop: number;
  hostScrollLeft: number;
  tableScrollTop: number;
  tableScrollLeft: number;
};

export const MAX_LIST_SCROLL_ENTRIES = 60;

const positions = new Map<string, ListScrollPosition>();

/** Normalizes a route path so `/contracts/` and `/contracts` share a key. */
export function normalizeListScrollPath(path: string): string {
  const normalized = path.replace(/\/+$/, '');
  return normalized || '/';
}

/**
 * Normalizes route query like the list pages' URL contract:
 * empty values and page=1 are omitted, keys are sorted.
 */
export function normalizeListScrollQuery(query: Record<string, unknown> | undefined): string {
  if (!query) return '';
  const entries: Array<[string, string]> = [];
  for (const key of Object.keys(query).sort()) {
    const raw = query[key];
    if (raw === '' || raw === undefined || raw === null) continue;

    if (Array.isArray(raw)) {
      const values = raw.filter((value): value is string => typeof value === 'string' && value !== '');
      if (!values.length) continue;
      if (key === 'page' && values.length === 1 && values[0] === '1') continue;
      entries.push([key, values.join('\u0001')]);
      continue;
    }

    const value = String(raw);
    if (!value) continue;
    if (key === 'page' && value === '1') continue;
    entries.push([key, value]);
  }
  return entries
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

export function buildListScrollKey(
  accountId: number | string | null | undefined,
  path: string,
  query: Record<string, unknown> | undefined,
): string {
  const scope =
    accountId === null || accountId === undefined || accountId === ''
      ? 'anonymous'
      : String(accountId);
  return `${scope}:${normalizeListScrollPath(path)}?${normalizeListScrollQuery(query)}`;
}

export function saveListScrollPosition(key: string, position: ListScrollPosition): void {
  if (positions.has(key)) {
    positions.delete(key);
  }
  positions.set(key, position);
  while (positions.size > MAX_LIST_SCROLL_ENTRIES) {
    const oldest = positions.keys().next().value;
    if (oldest === undefined) break;
    positions.delete(oldest);
  }
}

export function getListScrollPosition(key: string): ListScrollPosition | undefined {
  return positions.get(key);
}

/** Clears all saved positions, used when the login session changes. */
export function resetListScrollRestore(): void {
  positions.clear();
}
