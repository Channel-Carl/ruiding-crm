import { describe, expect, it } from 'vitest';
import { ancestorPath, assembleLeafPaths, wouldCreateParentCycle } from '../../api/src/lib/tree';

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

  it('assembles leaf paths from recursive CTE rows', () => {
    const paths = assembleLeafPaths([
      { leafId: 3, name: '通量', depth: 0 },
      { leafId: 3, name: '呼吸', depth: 1 },
      { leafId: 3, name: '土壤', depth: 2 },
      { leafId: 2, name: '呼吸', depth: 0 },
      { leafId: 2, name: '土壤', depth: 1 },
    ]);
    expect(paths.get(3)).toEqual(['土壤', '呼吸', '通量']);
    expect(paths.get(2)).toEqual(['土壤', '呼吸']);
  });
});
