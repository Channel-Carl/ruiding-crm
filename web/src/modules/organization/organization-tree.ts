import type { OrganizationUnitPublic } from '@ruiding/shared';

export type TreeNode = OrganizationUnitPublic & { children?: TreeNode[] };

type MapPathNode = {
  id: number;
  childOrgs?: Array<{ id: number }>;
};

export function findUnlinkedMapPathParents(
  path: Array<{ id: number }>,
  mapData: Record<number, MapPathNode>,
): number[] {
  return path.slice(0, -1).flatMap((parent, index) => {
    const child = path[index + 1];
    if (!child) return [];
    const isLinked = mapData[parent.id]?.childOrgs?.some((item) => item.id === child.id);
    return isLinked ? [] : [parent.id];
  });
}

export function placeholderChild(
  id: number,
  type: OrganizationUnitPublic['type'],
  importance: OrganizationUnitPublic['importance'],
): TreeNode {
  return {
    id: -id,
    parentId: id,
    type,
    name: '…',
    shortName: null,
    province: null,
    city: null,
    address: null,
    website: null,
    importance,
    isInternal: false,
    ownerAccountId: null,
    remark: null,
    rowVersion: 1,
    createdAt: '',
    updatedAt: '',
    archivedAt: null,
    path: [],
    hasChildren: false,
  };
}

export function mergeOrganizationChildren(
  existingChildren: TreeNode[] | undefined,
  incomingChildren: OrganizationUnitPublic[],
): TreeNode[] {
  const existingById = new Map(
    (existingChildren ?? []).filter((item) => item.id > 0).map((item) => [item.id, item]),
  );

  return incomingChildren.map((incoming) => {
    const existing = existingById.get(incoming.id);
    if (!existing) {
      return {
        ...incoming,
        children: incoming.hasChildren
          ? [placeholderChild(incoming.id, incoming.type, incoming.importance)]
          : [],
      };
    }

    const loadedChildren = existing.children ?? [];
    Object.assign(existing, incoming);
    existing.children = incoming.hasChildren
      ? loadedChildren.length > 0
        ? loadedChildren
        : [placeholderChild(incoming.id, incoming.type, incoming.importance)]
      : [];
    return existing;
  });
}

export const TREE_WIDTH_STORAGE_KEY = 'crm:customer-map:tree-width';
export const DEFAULT_TREE_WIDTH = 340;
export const MIN_TREE_WIDTH = 220;
export const MAX_TREE_WIDTH = 680;

export function clampTreeWidth(width: number, maxAllowed: number = MAX_TREE_WIDTH): number {
  return Math.max(MIN_TREE_WIDTH, Math.min(maxAllowed, width));
}
