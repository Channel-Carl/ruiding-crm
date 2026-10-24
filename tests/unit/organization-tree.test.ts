import type { OrganizationUnitPublic } from '@ruiding/shared';
import { describe, expect, it } from 'vitest';
import {
  findUnlinkedMapPathParents,
  mergeOrganizationChildren,
  type TreeNode,
} from '../../web/src/modules/organization/organization-tree';

function org(
  id: number,
  name: string,
  hasChildren: boolean,
  children?: TreeNode[],
): TreeNode {
  return {
    id,
    parentId: null,
    type: 'college',
    name,
    shortName: null,
    province: null,
    city: null,
    address: null,
    website: null,
    importance: 'normal',
    isInternal: false,
    ownerAccountId: null,
    remark: null,
    rowVersion: 1,
    createdAt: '2026-08-30T00:00:00.000Z',
    updatedAt: '2026-08-30T00:00:00.000Z',
    archivedAt: null,
    path: [name],
    hasChildren,
    children,
  };
}

describe('organization tree merging', () => {
  it('preserves an already loaded descendant when a parent response arrives later', () => {
    const laboratory = org(3, '生态系统通量实验室', false, []);
    const college = org(2, '环境科学学院', true, [laboratory]);
    const incoming = org(2, '环境科学学院（更新）', true);

    const result = mergeOrganizationChildren(
      [college],
      [incoming as OrganizationUnitPublic],
    );

    expect(result[0]).toBe(college);
    expect(result[0]?.name).toBe('环境科学学院（更新）');
    expect(result[0]?.children).toEqual([laboratory]);
  });

  it('creates a placeholder only for a new unloaded branch', () => {
    const result = mergeOrganizationChildren([], [org(4, '新学院', true)]);

    expect(result[0]?.children?.[0]?.id).toBe(-4);
  });

  it('removes stale descendants when the server reports no children', () => {
    const existing = org(2, '环境科学学院', true, [org(3, '实验室', false, [])]);
    const incoming = org(2, '环境科学学院', false);

    const result = mergeOrganizationChildren([existing], [incoming]);

    expect(result[0]?.children).toEqual([]);
  });
});

describe('organization map path hydration', () => {
  it('loads every parent whose next path node is not connected yet', () => {
    const path = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
    const mapData = {
      1: { id: 1, childOrgs: [{ id: 2 }] },
      2: { id: 2, childOrgs: [{ id: 99 }] },
      3: { id: 3 },
    };

    expect(findUnlinkedMapPathParents(path, mapData)).toEqual([2, 3]);
  });

  it('does not reload a fully connected selected path', () => {
    const path = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const mapData = {
      1: { id: 1, childOrgs: [{ id: 2 }] },
      2: { id: 2, childOrgs: [{ id: 3 }] },
    };

    expect(findUnlinkedMapPathParents(path, mapData)).toEqual([]);
  });
});


describe('organization tree width resizing', () => {
  it('clamps width within min and max boundaries', async () => {
    const { clampTreeWidth, MIN_TREE_WIDTH, MAX_TREE_WIDTH, DEFAULT_TREE_WIDTH } = await import(
      '../../web/src/modules/organization/organization-tree'
    );
    expect(DEFAULT_TREE_WIDTH).toBe(340);
    expect(MIN_TREE_WIDTH).toBe(220);
    expect(MAX_TREE_WIDTH).toBe(680);

    expect(clampTreeWidth(150)).toBe(220);
    expect(clampTreeWidth(400)).toBe(400);
    expect(clampTreeWidth(800)).toBe(680);
    expect(clampTreeWidth(500, 450)).toBe(450);
  });
});
