import type { Router } from 'vue-router';
import chinaMapUrl from '../modules/foundation/home/china.svg?url';

const loaded = new Set<string>();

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

export function prefetchWhenIdle(task: () => void): void {
  const run = () => {
    try {
      task();
    } catch {
      // ignore idle prefetch failures
    }
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 2500 });
    return;
  }
  window.setTimeout(run, 200);
}

function loadLazy(component: unknown): void {
  if (typeof component !== 'function') {
    return;
  }
  try {
    const result = (component as () => unknown)();
    if (result && typeof result === 'object' && 'then' in result) {
      void (result as Promise<unknown>).catch(() => undefined);
    }
  } catch {
    // ignore synchronous functional components
  }
}

export function prefetchRoute(router: Router, path: string): void {
  if (loaded.has(path)) {
    return;
  }
  loaded.add(path);
  const resolved = router.resolve(path);
  for (const record of resolved.matched) {
    const views = record.components;
    if (!views) {
      continue;
    }
    for (const component of Object.values(views)) {
      loadLazy(component);
    }
  }
}

export function prefetchFetch(url: string): void {
  if (loaded.has(url) || typeof document === 'undefined') {
    return;
  }
  loaded.add(url);
  const link = document.createElement('link');
  link.rel = 'prefetch';
  link.as = 'fetch';
  link.crossOrigin = 'anonymous';
  link.href = url;
  document.head.appendChild(link);
}

export function prefetchChinaMap(): void {
  prefetchFetch(chinaMapUrl);
}

/** Start the landing chunk while auth hydrate is still in flight. */
export function prefetchBoot(pathname: string): void {
  if (pathname === '/setup') {
    void import('../modules/auth/SetupPage.vue');
    return;
  }
  if (pathname === '/login') {
    void import('../modules/auth/LoginPage.vue');
    return;
  }
  if (pathname === '/change-password') {
    void import('../modules/auth/ChangePasswordPage.vue');
    return;
  }
  void import('../layouts/AppLayout.vue');
  if (pathname === '/' || pathname === '') {
    void import('../modules/foundation/FoundationHomePage.vue');
    prefetchChinaMap();
  }
}
