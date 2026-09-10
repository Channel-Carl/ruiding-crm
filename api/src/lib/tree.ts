export function wouldCreateParentCycle(
  nodeId: number,
  newParentId: number | null,
  parentOf: ReadonlyMap<number, number | null>,
): boolean {
  if (newParentId === null) {
    return false;
  }
  if (newParentId === nodeId) {
    return true;
  }
  const seen = new Set<number>();
  let current: number | null = newParentId;
  while (current !== null) {
    if (current === nodeId) {
      return true;
    }
    if (seen.has(current)) {
      return true;
    }
    seen.add(current);
    current = parentOf.has(current) ? (parentOf.get(current) ?? null) : null;
  }
  return false;
}

export function ancestorPath(
  nodeId: number,
  parentOf: ReadonlyMap<number, number | null>,
  nameOf: ReadonlyMap<number, string>,
): string[] {
  const parts: string[] = [];
  const seen = new Set<number>();
  let current: number | null = nodeId;
  while (current !== null && !seen.has(current)) {
    seen.add(current);
    const name = nameOf.get(current);
    if (name) {
      parts.unshift(name);
    }
    current = parentOf.get(current) ?? null;
  }
  return parts;
}

export function assembleLeafPaths(
  rows: Array<{ leafId: number; name: string; depth: number }>,
): Map<number, string[]> {
  const buckets = new Map<number, Array<{ name: string; depth: number }>>();
  for (const row of rows) {
    const list = buckets.get(row.leafId) ?? [];
    list.push(row);
    buckets.set(row.leafId, list);
  }
  const paths = new Map<number, string[]>();
  for (const [leafId, items] of buckets) {
    items.sort((a, b) => b.depth - a.depth);
    paths.set(
      leafId,
      items.map((item) => item.name),
    );
  }
  return paths;
}
