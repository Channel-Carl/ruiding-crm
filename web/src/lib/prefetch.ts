import type { Router } from 'vue-router';
const routeLoads = new Map<string, Promise<void>>();

type NetworkInformation = {
  saveData?: boolean;
  effectiveType?: string;
};

export function canIdlePrefetch(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const connection = (navigator as Navigator & { connection?: NetworkInformation }).connection;
  if (connection?.saveData) {
    return false;
  }
  if (connection?.effectiveType === 'slow-2g' || connection?.effectiveType === '2g') {
    return false;
  }
  return true;
}

export function prefetchWhenIdle(task: () => void): () => void {
  if (!canIdlePrefetch()) return () => undefined;
  const run = () => {
    try {
      task();
    } catch {
      // ignore idle prefetch failures
    }
  };
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 2500 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, 200);
  return () => window.clearTimeout(id);
}

export function resetRouteLoads(): void {
  routeLoads.clear();
}

export function prefetchRoute(router: Router, path: string): void {
  if (!canIdlePrefetch() || routeLoads.has(path)) return;
  const resolved = router.resolve(path);
  const components = new Set(
    resolved.matched.flatMap((record) => Object.values(record.components ?? {})),
  );
  const pending = Promise.all(
    [...components]
      .filter((component) => typeof component === 'function')
      .map((component) => Promise.resolve().then(() => (component as () => unknown)())),
  )
    .then(() => undefined)
    .catch(() => {
      // Prefetch is optional; navigation still reports its own loading errors.
      routeLoads.delete(path);
    });
  routeLoads.set(path, pending);
}

/** Public entrypoints can load before identity is known. Private routes warm after the guard. */
export function prefetchBoot(router: Router, pathname: string): void {
  if (router.resolve(pathname).meta.public) prefetchRoute(router, pathname);
}
