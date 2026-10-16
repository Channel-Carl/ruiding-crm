export type FieldDiff = { field: string; before: unknown; after: unknown };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function fieldDiff(before: unknown, after: unknown, prefix = ''): FieldDiff[] {
  if ((before == null && after == null) || Object.is(before, after)) {
    return [];
  }
  if (isPlainObject(before) || isPlainObject(after)) {
    const left = isPlainObject(before) ? before : {};
    const right = isPlainObject(after) ? after : {};
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    const diffs: FieldDiff[] = [];
    for (const key of [...keys].sort()) {
      const path = prefix ? `${prefix}.${key}` : key;
      diffs.push(...fieldDiff(left[key], right[key], path));
    }
    return diffs;
  }
  if (JSON.stringify(before) === JSON.stringify(after)) {
    return [];
  }
  return [{ field: prefix || '(root)', before, after }];
}
