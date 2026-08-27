import { describe, expect, it } from 'vitest';
import {
  CONTACT_CARD_H,
  layoutMindMap,
  ORG_CARD_H,
  ORG_CARD_W,
  subtreeBlockHeight,
  type LayoutInputNode,
} from '../../web/src/modules/organization/org-map-layout';

function orgNode(key: string, children: LayoutInputNode[] = []): LayoutInputNode {
  return {
    key,
    kind: 'org',
    label: key,
    width: ORG_CARD_W,
    height: ORG_CARD_H,
    children,
  };
}

function contactNode(key: string): LayoutInputNode {
  return {
    key,
    kind: 'contact',
    label: key,
    width: 160,
    height: CONTACT_CARD_H,
    children: [],
  };
}

describe('org-map-layout', () => {
  it('collapsing children reduces subtree block height', () => {
    const expanded = orgNode('root', [orgNode('child-a'), orgNode('child-b')]);
    const collapsed = orgNode('root', []);
    expect(subtreeBlockHeight(collapsed)).toBeLessThan(subtreeBlockHeight(expanded));
  });

  it('contact leaves do not add nested layout height', () => {
    const withContacts = orgNode('root', [contactNode('c1'), contactNode('c2')]);
    const leafHeight = subtreeBlockHeight(contactNode('c1'));
    const blockHeight = subtreeBlockHeight(withContacts);
    expect(blockHeight).toBeGreaterThan(ORG_CARD_H);
    expect(leafHeight).toBe(CONTACT_CARD_H);
    expect(withContacts.children.every((child) => child.children.length === 0)).toBe(true);
  });

  it('layoutMindMap positions parent centered over children', () => {
    const root = orgNode('org:1', [orgNode('org:2'), orgNode('org:3')]);
    const { nodes, toggles } = layoutMindMap(root);
    const parent = nodes.find((n) => n.key === 'org:1');
    const first = nodes.find((n) => n.key === 'org:2');
    const last = nodes.find((n) => n.key === 'org:3');
    expect(parent).toBeTruthy();
    expect(first).toBeTruthy();
    expect(last).toBeTruthy();
    const midChildY = (first!.y + last!.y + last!.height) / 2;
    expect(parent!.y + parent!.height / 2).toBeCloseTo(midChildY, 0);
    expect(toggles.length).toBe(0);
  });

  it('emits a collapse toggle when an org has child orgs', () => {
    const root: LayoutInputNode = {
      ...orgNode('org:1', [orgNode('org:2')]),
      meta: { orgId: 1, hasChildOrgs: true, orgCollapsed: false },
    };
    const { toggles } = layoutMindMap(root);
    expect(toggles.some((item) => item.kind === 'org-children' && item.orgId === 1 && !item.collapsed)).toBe(true);
  });
});
