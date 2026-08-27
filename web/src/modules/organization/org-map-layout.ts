export const ORG_CARD_W = 212;
export const ORG_CARD_H = 66;
export const CONTACT_CARD_W = 176;
export const CONTACT_CARD_H = 46;
export const LAYOUT_GAP_X = 64;
export const LAYOUT_GAP_Y = 14;
export const LAYOUT_PAD = 34;

export type MapNodeKind = 'org' | 'contact';

export type LayoutInputNode = {
  key: string;
  kind: MapNodeKind;
  label: string;
  sublabel?: string;
  width: number;
  height: number;
  children: LayoutInputNode[];
  meta?: {
    orgId?: number;
    contactId?: number;
    hasChildOrgs?: boolean;
    hasContacts?: boolean;
    orgCollapsed?: boolean;
    contactsExpanded?: boolean;
    contactsMore?: number;
    type?: string;
  };
};

export type PositionedNode = LayoutInputNode & {
  x: number;
  y: number;
};

export type LayoutEdge = {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  midX: number;
};

export type LayoutToggle = {
  key: string;
  orgId: number;
  kind: 'org-children' | 'contacts';
  collapsed: boolean;
  x: number;
  y: number;
};

export function subtreeBlockHeight(node: LayoutInputNode): number {
  if (node.children.length === 0) return node.height;
  const sum = node.children.reduce(
    (acc, child, i) => acc + subtreeBlockHeight(child) + (i > 0 ? LAYOUT_GAP_Y : 0),
    0,
  );
  return Math.max(node.height, sum);
}

export function layoutMindMap(root: LayoutInputNode): {
  nodes: PositionedNode[];
  edges: LayoutEdge[];
  toggles: LayoutToggle[];
  width: number;
  height: number;
} {
  const nodes: PositionedNode[] = [];
  const edges: LayoutEdge[] = [];
  const toggles: LayoutToggle[] = [];
  const stride = ORG_CARD_W + LAYOUT_GAP_X;

  function place(node: LayoutInputNode, depth: number, topY: number): { y: number; height: number; bottom: number } {
    const x = LAYOUT_PAD + depth * stride;

    if (node.children.length === 0) {
      const positioned: PositionedNode = { ...node, x, y: topY };
      nodes.push(positioned);
      addToggles(positioned);
      return { y: topY, height: node.height, bottom: topY + node.height };
    }

    let childCursor = topY;
    const childBoxes: Array<{ y: number; height: number }> = [];
    for (let i = 0; i < node.children.length; i += 1) {
      const child = node.children[i];
      if (!child) continue;
      const box = place(child, depth + 1, childCursor);
      childBoxes.push(box);
      childCursor = box.bottom + LAYOUT_GAP_Y;
    }

    const first = childBoxes[0];
    const last = childBoxes[childBoxes.length - 1];
    let y = topY;
    if (first && last) {
      const blockCenter = (first.y + last.y + last.height) / 2;
      y = Math.max(topY, blockCenter - node.height / 2);
    }

    const positioned: PositionedNode = { ...node, x, y };
    nodes.push(positioned);
    addToggles(positioned);

    const parentMidY = y + node.height / 2;
    const midX = x + node.width + LAYOUT_GAP_X / 2;
    for (let i = 0; i < node.children.length; i += 1) {
      const child = node.children[i];
      const box = childBoxes[i];
      if (!child || !box) continue;
      const childX = LAYOUT_PAD + (depth + 1) * stride;
      const childMidY = box.y + box.height / 2;
      edges.push({
        key: `${node.key}->${child.key}`,
        x1: x + node.width,
        y1: parentMidY,
        x2: childX,
        y2: childMidY,
        midX,
      });
    }

    return { y, height: node.height, bottom: Math.max(childCursor - LAYOUT_GAP_Y, y + node.height) };
  }

  function addToggles(node: PositionedNode) {
    const orgId = node.meta?.orgId;
    if (node.kind !== 'org' || !orgId) return;
    const x = node.x + node.width + 6;
    const midY = node.y + node.height / 2;
    const hasChildOrgs = Boolean(node.meta?.hasChildOrgs);
    const hasContacts = Boolean(node.meta?.hasContacts);
    if (hasChildOrgs) {
      toggles.push({
        key: `toggle-org:${orgId}`,
        orgId,
        kind: 'org-children',
        collapsed: Boolean(node.meta?.orgCollapsed),
        x,
        y: hasContacts ? midY - 10 : midY - 8,
      });
    }
    if (hasContacts) {
      toggles.push({
        key: `toggle-contacts:${orgId}`,
        orgId,
        kind: 'contacts',
        collapsed: !node.meta?.contactsExpanded,
        x,
        y: hasChildOrgs ? midY + 6 : midY - 8,
      });
    }
  }

  place(root, 0, LAYOUT_PAD);

  let maxX = LAYOUT_PAD;
  let maxY = LAYOUT_PAD;
  for (const node of nodes) {
    maxX = Math.max(maxX, node.x + node.width);
    maxY = Math.max(maxY, node.y + node.height);
  }
  return { nodes, edges, toggles, width: maxX + LAYOUT_PAD, height: maxY + LAYOUT_PAD };
}
