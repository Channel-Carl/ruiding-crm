import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Router } from 'vue-router';
import { queryClient } from '../../web/src/api/query-client';
import {
  prefetchRouteIntent,
  resetPrefetchState,
  scheduleAutoPrefetch,
} from '../../web/src/lib/route-data-prefetch';
import { beginRequest } from '../../web/src/lib/request-activity';

const PAGES = ['/contracts', '/workbench', '/contacts'];

function fakeRouter(path = '/') {
  let currentPath = path;
  const router = {
    resolve: () => ({ meta: {}, matched: [] }),
    currentRoute: {
      get value() {
        return { path: currentPath };
      },
    },
  } as unknown as Router;
  return {
    router,
    navigate(nextPath: string) {
      currentPath = nextPath;
    },
  };
}

const pendingResolvers: Array<() => void> = [];

function stubFetch() {
  const calls: string[] = [];
  const pending: Array<() => void> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Promise<Response>((resolve) => {
        const done = () =>
          resolve(
            new Response(JSON.stringify({ data: { items: [], page: { total: 0 } } }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        pending.push(done);
        pendingResolvers.push(done);
      });
    }),
  );
  return {
    calls,
    pendingCount: () => pending.length,
    resolveNext() {
      const next = pending.shift();
      if (!next) throw new Error('no pending fetch');
      next();
    },
  };
}

async function flush() {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(250);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', { connection: { effectiveType: '4g' } });
  vi.stubGlobal('window', globalThis);
  resetPrefetchState();
  queryClient.clear();
});

afterEach(async () => {
  resetPrefetchState();
  while (pendingResolvers.length) pendingResolvers.shift()!();
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
  queryClient.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('route data prefetch scheduler', () => {
  it('prepares at most two distinct pages automatically and never repeats them', async () => {
    const { router } = fakeRouter('/');
    const net = stubFetch();

    scheduleAutoPrefetch(router, PAGES);
    await vi.advanceTimersByTimeAsync(250);
    expect(net.calls).toHaveLength(1);

    net.resolveNext();
    await flush();
    expect(net.calls).toHaveLength(2);

    net.resolveNext();
    await flush();

    scheduleAutoPrefetch(router, PAGES);
    await vi.advanceTimersByTimeAsync(250);
    expect(net.calls).toHaveLength(2);
  });

  it('keeps a single automatic data request in flight', async () => {
    const { router } = fakeRouter('/');
    const net = stubFetch();

    scheduleAutoPrefetch(router, PAGES);
    await vi.advanceTimersByTimeAsync(250);
    expect(net.pendingCount()).toBe(1);

    scheduleAutoPrefetch(router, PAGES);
    await vi.advanceTimersByTimeAsync(250);
    scheduleAutoPrefetch(router, PAGES);
    await vi.advanceTimersByTimeAsync(250);
    expect(net.calls).toHaveLength(1);
    expect(net.pendingCount()).toBe(1);

    net.resolveNext();
    await flush();
    net.resolveNext();
    await flush();
  });

  it('waits for foreground requests and skips the current and already prepared routes', async () => {
    const { router } = fakeRouter('/contracts');
    const net = stubFetch();
    const finishRequest = beginRequest();

    scheduleAutoPrefetch(router, PAGES);
    await vi.advanceTimersByTimeAsync(250);
    expect(net.calls).toHaveLength(0);

    finishRequest();
    scheduleAutoPrefetch(router, PAGES);
    await vi.advanceTimersByTimeAsync(250);
    expect(net.calls[0]).toContain('/api/v1/tasks');

    net.resolveNext();
    await flush();
    expect(net.calls[1]).toContain('/api/v1/contacts');

    net.resolveNext();
    await flush();
  });

  it('lets intent prefetch bypass the automatic budget without repeating a route', async () => {
    const { router } = fakeRouter('/');
    const net = stubFetch();

    scheduleAutoPrefetch(router, PAGES);
    await vi.advanceTimersByTimeAsync(250);
    net.resolveNext();
    await flush();
    net.resolveNext();
    await flush();
    expect(net.calls).toHaveLength(2);

    prefetchRouteIntent(router, '/contacts');
    await flush();
    expect(net.calls).toHaveLength(3);
    expect(net.calls[2]).toContain('/api/v1/contacts');

    prefetchRouteIntent(router, '/contacts');
    await flush();
    expect(net.calls).toHaveLength(3);

    net.resolveNext();
    await flush();
  });

  it('resets queued work, prepared routes and the automatic budget', async () => {
    const { router } = fakeRouter('/');
    const net = stubFetch();

    scheduleAutoPrefetch(router, PAGES);
    resetPrefetchState();
    await vi.advanceTimersByTimeAsync(250);
    expect(net.calls).toHaveLength(0);

    scheduleAutoPrefetch(router, PAGES);
    await vi.advanceTimersByTimeAsync(250);
    expect(net.calls).toHaveLength(1);

    net.resolveNext();
    await flush();
    resetPrefetchState();
    queryClient.clear();

    scheduleAutoPrefetch(router, PAGES);
    await vi.advanceTimersByTimeAsync(250);
    expect(net.calls).toHaveLength(2);

    net.resolveNext();
    await flush();
  });
});
