import { describe, expect, it } from 'vitest';
import { fieldDiff } from '../../api/src/lib/field-diff';

describe('fieldDiff', () => {
  it('returns field-level changes without dumping unchanged keys', () => {
    expect(
      fieldDiff(
        { name: '甲', title: '副教授', nested: { a: 1 } },
        { name: '乙', title: '副教授', nested: { a: 2 } },
      ),
    ).toEqual([
      { field: 'name', before: '甲', after: '乙' },
      { field: 'nested.a', before: 1, after: 2 },
    ]);
  });
});
