import { expect, test } from 'vitest';
import { columnOptions, compareTableValues, matchesColumnFilter, matchesTableValue } from '../../web/src/lib/table-view';

test('offers unique cell values including blanks and matches checked values exactly', () => {
  expect(columnOptions(['已读', '未读', '已读', null]).entries.map(({ key }) => key))
    .toEqual(['未读', '已读', '']);
  const filter = { keys: new Set(['已读', '']) };
  expect(matchesColumnFilter('已读', '已读', filter)).toBe(true);
  expect(matchesColumnFilter(null, null, filter)).toBe(true);
  expect(matchesColumnFilter('部分已读', '部分已读', filter)).toBe(false);
});

test('matches search keywords case-insensitively', () => {
  expect(matchesTableValue('ＡＢＣ 105', 'abc')).toBe(true);
  expect(matchesTableValue(['北京', '上海'], '海')).toBe(true);
  expect(matchesTableValue(null, 'test')).toBe(false);
});

test('compares numbers numerically, text with Chinese collator and dates by timestamp', () => {
  expect([200, 20, 5].sort((a, b) => compareTableValues(a, b, 'asc'))).toEqual([5, 20, 200]);
  expect(compareTableValues(null, 5, 'desc')).toBeGreaterThan(0);
  expect(compareTableValues('2026-11-07T01:00:00+08:00', '2026-11-06T18:00:00Z', 'asc', 'date')).toBeLessThan(0);
});
