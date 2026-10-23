import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';

/** Debounce requests and prevent an obsolete response from replacing a newer search. */
export function useDebouncedSearch<T>(
  source: Ref<string>,
  search: (query: string, signal: AbortSignal) => Promise<T>,
) {
  const data = shallowRef<T | null>(null);
  const error = shallowRef<unknown>(null);
  const loading = ref(false);
  const stop = watch(
    () => source.value.trim(),
    (query, _oldQuery, onCleanup) => {
      data.value = null;
      error.value = null;
      loading.value = false;
      if (!query) return;
      const controller = new AbortController();
      const timer = globalThis.setTimeout(async () => {
        loading.value = true;
        try {
          const result = await search(query, controller.signal);
          if (!controller.signal.aborted) data.value = result;
        } catch (cause) {
          if (!controller.signal.aborted) error.value = cause;
        } finally {
          if (!controller.signal.aborted) loading.value = false;
        }
      }, 300);
      onCleanup(() => {
        globalThis.clearTimeout(timer);
        controller.abort();
      });
    },
    { immediate: true },
  );
  onScopeDispose(stop);
  return { data, error, loading };
}
