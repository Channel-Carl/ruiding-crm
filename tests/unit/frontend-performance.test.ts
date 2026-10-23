import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import type { Router } from 'vue-router';
import type { AccountPublic } from '@ruiding/shared';
import { useDebouncedSearch } from '../../web/src/composables/useDebouncedSearch';
import { prefetchBoot, prefetchRoute } from '../../web/src/lib/prefetch';
import { queryClient } from '../../web/src/api/query-client';
import { useAuthStore } from '../../web/src/stores/auth';
import * as authApi from '../../web/src/api/auth';

vi.mock('../../web/src/api/auth', () => ({
  getMe: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  setActivePinia(createPinia());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  queryClient.clear();
});

describe('search request scheduling', () => {
  it('searches an initial URL query without requiring another keystroke', async () => {
    vi.useFakeTimers();
    const search = vi.fn().mockResolvedValue('initial result');
    const scope = effectScope();
    const result = scope.run(() => useDebouncedSearch(ref('initial'), search))!;
    await vi.advanceTimersByTimeAsync(300);
    expect(search).toHaveBeenCalledTimes(1);
    expect(result.data.value).toBe('initial result');
    scope.stop();
  });
  it('coalesces keystrokes and ignores stale responses even if the transport cannot cancel', async () => {
    vi.useFakeTimers();
    const source = ref('');
    const first = deferred<string>();
    const second = deferred<string>();
    const search = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const scope = effectScope();
    const result = scope.run(() => useDebouncedSearch(source, search))!;
    source.value = 'a';
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    source.value = 'ab';
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0][0]).toBe('ab');
    source.value = 'abc';
    await nextTick();
    expect(search.mock.calls[0][1].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    second.resolve('latest');
    await nextTick();
    first.resolve('obsolete');
    await nextTick();
    expect(result.data.value).toBe('latest');
    scope.stop();
  });

  it('disposes pending work and exposes real request failures', async () => {
    vi.useFakeTimers();
    const source = ref('');
    const failure = new Error('search unavailable');
    const search = vi.fn().mockRejectedValue(failure);
    const scope = effectScope();
    const result = scope.run(() => useDebouncedSearch(source, search))!;
    source.value = 'name';
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
    expect(result.error.value).toBe(failure);
    source.value = 'next';
    await nextTick();
    scope.stop();
    await vi.advanceTimersByTimeAsync(300);
    expect(search).toHaveBeenCalledTimes(1);
  });
});

describe('route code prefetch', () => {
  it('warms only a public entrypoint before authentication and deduplicates matched factories', async () => {
    vi.stubGlobal('navigator', { connection: { effectiveType: '4g' } });
    const component = vi.fn().mockResolvedValue({ default: {} });
    const router = {
      resolve: (path: string) => ({
        meta: { public: path === '/public-performance-test' },
        matched: [{ components: { default: component } }, { components: { default: component } }],
      }),
    } as unknown as Router;
    prefetchBoot(router, '/private-performance-test');
    await Promise.resolve();
    expect(component).not.toHaveBeenCalled();
    prefetchBoot(router, '/public-performance-test');
    prefetchRoute(router, '/public-performance-test');
    await Promise.resolve();
    expect(component).toHaveBeenCalledTimes(1);
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    prefetchRoute(router, '/save-data-performance-test');
    await Promise.resolve();
    expect(component).toHaveBeenCalledTimes(1);
  });
});

describe('session-scoped query reuse', () => {
  const account = (id: number) =>
    ({ id, isAdmin: true, permissions: [], contractFieldPermissions: {} }) as AccountPublic;

  it('shares authentication hydration and clears cached business data on account changes', async () => {
    const pending = deferred<AccountPublic>();
    vi.mocked(authApi.getMe).mockReturnValue(pending.promise);
    const auth = useAuthStore();
    const first = auth.hydrate();
    const second = auth.hydrate();
    expect(authApi.getMe).toHaveBeenCalledTimes(1);
    pending.resolve(account(1));
    await Promise.all([first, second]);
    queryClient.setQueryData(['contracts', 'receivables-summary'], { amount: 100 });
    vi.mocked(authApi.login).mockResolvedValue(account(2));
    await auth.login('test', 'test');
    expect(auth.account?.id).toBe(2);
    expect(queryClient.getQueryData(['contracts', 'receivables-summary'])).toBeUndefined();
    queryClient.setQueryData(['contracts'], { private: true });
    vi.mocked(authApi.logout).mockResolvedValue();
    await auth.logout();
    expect(auth.account).toBeNull();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it('does not let a late hydration response overwrite a new login', async () => {
    const pending = deferred<AccountPublic>();
    vi.mocked(authApi.getMe).mockReturnValue(pending.promise);
    vi.mocked(authApi.login).mockResolvedValue(account(2));
    const auth = useAuthStore();
    const hydration = auth.hydrate();
    await auth.login('test', 'test');
    pending.resolve(account(1));
    await hydration;
    expect(auth.account?.id).toBe(2);
  });
});
