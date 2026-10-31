import { describe, expect, it } from 'vitest';
import {
  MAX_LIST_SCROLL_ENTRIES,
  buildListScrollKey,
  getListScrollPosition,
  normalizeListScrollQuery,
  resetListScrollRestore,
  saveListScrollPosition,
} from '../../web/src/lib/list-scroll-store';

describe('list scroll restore store', () => {
  it('normalizes query order and omits empty values and page 1', () => {
    expect(
      normalizeListScrollQuery({
        page: '1',
        q: '性能 合同',
        status: 'performing',
        empty: undefined,
        blank: '',
      }),
    ).toBe('q=%E6%80%A7%E8%83%BD%20%E5%90%88%E5%90%8C&status=performing');
    expect(normalizeListScrollQuery({ page: '2', q: 'a' })).toBe('page=2&q=a');
    expect(normalizeListScrollQuery(undefined)).toBe('');
  });

  it('isolates positions by account and normalized route', () => {
    const first = buildListScrollKey(1, '/contracts/', { page: '2', q: 'a' });
    const second = buildListScrollKey(1, '/contracts', { q: 'a', page: '2' });
    const otherAccount = buildListScrollKey(2, '/contracts', { q: 'a', page: '2' });
    expect(first).toBe(second);
    expect(first).not.toBe(otherAccount);
  });

  it('keeps the newest positions within the cap and can be reset', () => {
    resetListScrollRestore();
    for (let index = 0; index <= MAX_LIST_SCROLL_ENTRIES; index += 1) {
      saveListScrollPosition(`key-${index}`, {
        hostScrollTop: index,
        hostScrollLeft: 0,
        tableScrollTop: 0,
        tableScrollLeft: 0,
      });
    }
    expect(getListScrollPosition('key-0')).toBeUndefined();
    expect(getListScrollPosition('key-1')?.hostScrollTop).toBe(1);
    expect(getListScrollPosition(`key-${MAX_LIST_SCROLL_ENTRIES}`)?.hostScrollTop).toBe(
      MAX_LIST_SCROLL_ENTRIES,
    );

    saveListScrollPosition('key-1', {
      hostScrollTop: 99,
      hostScrollLeft: 0,
      tableScrollTop: 0,
      tableScrollLeft: 0,
    });
    expect(getListScrollPosition('key-1')?.hostScrollTop).toBe(99);

    resetListScrollRestore();
    expect(getListScrollPosition('key-1')).toBeUndefined();
  });
});
