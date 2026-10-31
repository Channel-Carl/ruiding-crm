import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QueryClient, QueryObserver } from '../../web/node_modules/@tanstack/vue-query';
import { clearContractReads } from '../../web/src/api/contract-refresh';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let client: QueryClient;
const unsubscribes: Array<() => void> = [];

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } },
  });
});

afterEach(() => {
  for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
  client.clear();
});

describe('contract writes refresh affected reads', () => {
  it('clears visible old margin immediately and refetches it in the background', async () => {
    const key = ['contracts', 'margin', 1];
    client.setQueryData(key, { actualAmountCents: 100000 });
    const next = deferred<{ actualAmountCents: number }>();
    let reads = 0;
    const observer = new QueryObserver(client, {
      queryKey: key,
      queryFn: () => {
        reads += 1;
        return next.promise;
      },
    });
    unsubscribes.push(observer.subscribe(() => undefined));

    const refresh = clearContractReads(client, 'actual-amount');

    expect(reads).toBe(1);
    expect(client.getQueryData(key)).toBeUndefined();
    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(observer.getCurrentResult().isPending).toBe(true);
    next.resolve({ actualAmountCents: 120000 });
    await refresh;
    expect(observer.getCurrentResult().data).toEqual({ actualAmountCents: 120000 });
  });

  it('removes inactive lists while keeping authoritative details and unrelated queries', async () => {
    const detail = { id: 1, rowVersion: 2, actualAmountCents: 120000 };
    client.setQueryData(['contracts', 'detail', 1], detail);
    client.setQueryData(['contracts', { page: 1 }], { items: ['old'] });
    client.setQueryData(['dashboard'], { amount: 100000 });
    client.setQueryData(['contacts'], { items: ['unaffected'] });

    await clearContractReads(client, 'actual-amount');

    expect(client.getQueryData(['contracts', 'detail', 1])).toEqual(detail);
    expect(client.getQueryData(['contracts', { page: 1 }])).toBeUndefined();
    expect(client.getQueryData(['dashboard'])).toBeUndefined();
    expect(client.getQueryData(['contacts'])).toEqual({ items: ['unaffected'] });
  });

  it('cancels an inactive old list request so its late response cannot restore old data', async () => {
    const key = ['contracts', { page: 1 }];
    const old = deferred<{ items: string[] }>();
    let signal!: AbortSignal;
    const reading = client
      .fetchQuery({
        queryKey: key,
        queryFn: (context) => {
          signal = context.signal;
          return old.promise;
        },
      })
      .catch(() => undefined);

    await clearContractReads(client, 'actual-amount');
    expect(signal.aborted).toBe(true);
    old.resolve({ items: ['old'] });
    await reading;
    expect(client.getQueryData(key)).toBeUndefined();
  });

  it('cancels the active old margin request before starting its replacement', async () => {
    const key = ['contracts', 'margin', 1];
    const old = deferred<{ actualAmountCents: number }>();
    const next = deferred<{ actualAmountCents: number }>();
    let oldSignal!: AbortSignal;
    let reads = 0;
    const observer = new QueryObserver(client, {
      queryKey: key,
      queryFn: ({ signal }) => {
        reads += 1;
        if (reads === 1) {
          oldSignal = signal;
          return old.promise;
        }
        return next.promise;
      },
    });
    unsubscribes.push(observer.subscribe(() => undefined));

    const refresh = clearContractReads(client, 'actual-amount');
    expect(oldSignal.aborted).toBe(true);
    expect(reads).toBe(2);
    old.resolve({ actualAmountCents: 100000 });
    await Promise.resolve();
    expect(observer.getCurrentResult().data).toBeUndefined();
    next.resolve({ actualAmountCents: 120000 });
    await refresh;
    expect(observer.getCurrentResult().data).toEqual({ actualAmountCents: 120000 });
  });
});
