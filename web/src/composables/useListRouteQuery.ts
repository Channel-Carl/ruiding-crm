import { computed, ref, watch, type Ref } from 'vue';
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router';

/**
 * Normalizes query object:
 * - Omits null, undefined, and empty string ''
 * - Omits page if page is 1 or '1'
 * - Serializes numbers and booleans cleanly
 */
export function cleanQueryObject(
  current: Record<string, unknown>,
  next: Record<string, unknown>,
): LocationQueryRaw {
  const merged: Record<string, unknown> = { ...current, ...next };
  const cleaned: LocationQueryRaw = {};

  for (const [key, value] of Object.entries(merged)) {
    if (value === '' || value === undefined || value === null) {
      continue;
    }
    // Omit default page=1 from URL for cleaner links and consistent browser history
    if (key === 'page' && (value === 1 || value === '1')) {
      continue;
    }
    cleaned[key] = String(value);
  }

  return cleaned;
}

/**
 * Compares two query dictionaries, ignoring empty/undefined/null differences.
 */
export function isQueryEqual(
  current: Record<string, unknown>,
  next: LocationQueryRaw,
): boolean {
  const currentEntries = Object.entries(current).filter(
    ([, v]) => v !== '' && v !== undefined && v !== null,
  );
  const nextEntries = Object.entries(next).filter(
    ([, v]) => v !== '' && v !== undefined && v !== null,
  );

  const currentMap = new Map<string, string>();
  for (const [k, v] of currentEntries) {
    if (k === 'page' && (v === '1' || v === 1)) continue;
    currentMap.set(k, String(v));
  }

  const nextMap = new Map<string, string>();
  for (const [k, v] of nextEntries) {
    if (k === 'page' && (v === '1' || v === 1)) continue;
    nextMap.set(k, String(v));
  }

  if (currentMap.size !== nextMap.size) return false;
  for (const [key, val] of nextMap.entries()) {
    if (currentMap.get(key) !== val) return false;
  }
  return true;
}

export function useListRouteQuery() {
  const route = useRoute();
  const router = useRouter();

  function setQuery(next: Record<string, string | number | boolean | undefined | null>) {
    const cleaned = cleanQueryObject(route.query, next);
    if (!isQueryEqual(route.query, cleaned)) {
      void router.replace({ query: cleaned });
      return true;
    }
    return false;
  }

  function resetQuery(defaults?: Record<string, string | number | boolean | undefined | null>) {
    const cleaned = cleanQueryObject({}, defaults ?? {});
    if (!isQueryEqual(route.query, cleaned)) {
      void router.replace({ query: cleaned });
      return true;
    }
    return false;
  }

  return {
    setQuery,
    resetQuery,
  };
}

/**
 * Retains the previous total during query transitions to prevent
 * the pagination component from flashing "0" and bouncing to page 1.
 */
export function useStablePageMeta(totalRef: Ref<number | undefined> | (() => number | undefined)) {
  const lastTotal = ref(0);
  const getter = typeof totalRef === 'function' ? totalRef : () => totalRef.value;

  watch(getter, (val) => {
    if (typeof val === 'number') {
      lastTotal.value = val;
    }
  }, { immediate: true });

  const total = computed(() => getter() ?? lastTotal.value);

  return { total, stableTotal: total, lastTotal };
}
