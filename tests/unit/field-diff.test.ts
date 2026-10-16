import { describe, expect, it } from 'vitest';
import { fieldDiff } from '../../api/src/lib/field-diff';

describe('fieldDiff', () => {
  it('does not present missing-to-null as a business change and preserves zero or false values',()=>{
    expect(fieldDiff(null,{empty:null,zero:0,flag:false})).toEqual([{field:'flag',before:undefined,after:false},{field:'zero',before:undefined,after:0}]);
    expect(fieldDiff({optional:null},{})).toEqual([]);
  });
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
