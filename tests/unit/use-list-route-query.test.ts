import { describe, expect, it } from 'vitest';
import {
  cleanQueryObject,
  isQueryEqual,
} from '../../web/src/composables/useListRouteQuery';

describe('useListRouteQuery helper functions', () => {
  it('cleanQueryObject strips empty strings, nulls, and undefined', () => {
    const current = { q: 'nano', page: '2', brand: 'Leica' };
    const next = { q: '', brand: undefined, category: 'laser', note: null };
    const cleaned = cleanQueryObject(current, next);

    expect(cleaned).toEqual({
      page: '2',
      category: 'laser',
    });
  });

  it('cleanQueryObject strips page when page is 1 or "1"', () => {
    const current = { q: 'nano', page: '3' };
    const next = { page: 1 };
    const cleaned = cleanQueryObject(current, next);
    expect(cleaned.page).toBeUndefined();
    expect(cleaned.q).toBe('nano');

    const nextStr = { page: '1' };
    const cleanedStr = cleanQueryObject(current, nextStr);
    expect(cleanedStr.page).toBeUndefined();
  });

  it('isQueryEqual detects equivalent queries despite empty fields or page=1', () => {
    expect(
      isQueryEqual({ q: 'nano', page: '1' }, { q: 'nano' }),
    ).toBe(true);

    expect(
      isQueryEqual({ q: 'nano', empty: '' }, { q: 'nano' }),
    ).toBe(true);

    expect(
      isQueryEqual({ q: 'nano', page: '2' }, { q: 'nano', page: '2' }),
    ).toBe(true);

    expect(
      isQueryEqual({ q: 'nano', page: '2' }, { q: 'nano', page: '3' }),
    ).toBe(false);

    expect(
      isQueryEqual({ q: 'nano' }, { q: 'different' }),
    ).toBe(false);
  });
});
