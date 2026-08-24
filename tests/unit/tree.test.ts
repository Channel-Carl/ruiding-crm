import { describe, expect, it } from 'vitest';
import { ancestorPath, wouldCreateParentCycle } from '../../api/src/lib/tree';

describe('research topic tree helpers', () => {
  const parentOf = new Map<number, number | null>([
    [1, null],
    [2, 1],
    [3, 2],
  ]);
  const nameOf = new Map([
    [1, '土壤'],
    [2, '呼吸'],
    [3, '通量'],
  ]);

  it('rejects moving a node under itself or a descendant', () => {
    expect(wouldCreateParentCycle(1, 1, parentOf)).toBe(true);
    expect(wouldCreateParentCycle(1, 3, parentOf)).toBe(true);
    expect(wouldCreateParentCycle(2, 1, parentOf)).toBe(false);
    expect(wouldCreateParentCycle(3, null, parentOf)).toBe(false);
  });

  it('builds ancestor paths for move preview', () => {
    expect(ancestorPath(3, parentOf, nameOf)).toEqual(['土壤', '呼吸', '通量']);
  });
});
