import { describe, expect, it } from 'vitest';
import {
  calculateChanneledAdaptiveEdge,
  buildDynamicEdges,
  resolveLabelCollisions,
  CARD_WIDTH,
  CARD_HEIGHT,
  type RoutingNode,
} from '../../web/src/lib/relation-routing';
import type { RelationEdge } from '@ruiding/shared';
import {
  createThreeCardCollinearFixture,
  createTwoLabelsCollisionFixture,
  polylineIntersectsBox,
  boxesIntersect,
  parseSvgPathToPoints,
} from '../fixtures/global-relations-graph';

describe('relation-routing: 自适应分轨走线与防遮挡引擎', () => {
  it('当买方和实际使用者是同一机构时，连线分轨且标签错位防遮挡', () => {
    // 模拟机构节点在泳道 0 (x=30, y=60)，合同节点在泳道 4 (x=360, y=60)
    const orgPos = { x: 30, y: 60 };
    const contractPos = { x: 360, y: 60 };

    // 边 0: 买方
    const edgeBuyer = calculateChanneledAdaptiveEdge(orgPos, contractPos, 0, 2, '买方');
    // 边 1: 实际使用方
    const edgeEndUser = calculateChanneledAdaptiveEdge(orgPos, contractPos, 1, 2, '实际使用方');

    // 1. 验证两段路径物理分轨（不是重叠的同一条线）
    expect(edgeBuyer.d).not.toBe(edgeEndUser.d);

    // 2. 验证端点垂直拉开，不在同一中心点粘连
    // edgeBuyer 为偏上轨道，edgeEndUser 为偏下轨道
    // 验证标签在 X 轴与 Y 轴上同时错开
    expect(edgeBuyer.labelX).not.toBe(edgeEndUser.labelX);
    expect(edgeBuyer.labelY).not.toBe(edgeEndUser.labelY);

    // 3. 验证两个标签的包围盒互不重叠
    const boxBuyer = {
      left: edgeBuyer.labelX - edgeBuyer.boxWidth / 2,
      right: edgeBuyer.labelX + edgeBuyer.boxWidth / 2,
      top: edgeBuyer.labelY - 9,
      bottom: edgeBuyer.labelY + 9,
    };
    const boxEndUser = {
      left: edgeEndUser.labelX - edgeEndUser.boxWidth / 2,
      right: edgeEndUser.labelX + edgeEndUser.boxWidth / 2,
      top: edgeEndUser.labelY - 9,
      bottom: edgeEndUser.labelY + 9,
    };

    const hasHorizontalOverlap =
      boxBuyer.right > boxEndUser.left && boxBuyer.left < boxEndUser.right;
    const hasVerticalOverlap =
      boxBuyer.bottom > boxEndUser.top && boxBuyer.top < boxEndUser.bottom;

    // 两者绝不能同时在水平和垂直方向重叠（若两者同时为 true 则发生视觉重叠遮挡）
    expect(hasHorizontalOverlap && hasVerticalOverlap).toBe(false);
  });

  it('buildDynamicEdges 能自动处理多重平行边并聚合相同语义边', () => {
    interface TestNode extends RoutingNode {
      key: string;
      children: { key: string }[];
    }

    const nodes: TestNode[] = [
      {
        key: 'group:org',
        children: [{ key: 'org:1' }, { key: 'org:2' }],
      },
      {
        key: 'contract:10',
        children: [{ key: 'contract:10' }],
      },
    ];

    const coords = new Map<string, { x: number; y: number }>([
      ['group:org', { x: 30, y: 100 }],
      ['contract:10', { x: 400, y: 100 }],
    ]);

    // 模拟数据：
    // org:1 是 contract:10 的买方
    // org:2 也是 contract:10 的买方（折叠后同 label）
    // org:1 还是 contract:10 的实际使用方（买方与实际使用者同机构）
    const rawEdges: RelationEdge[] = [
      {
        key: 'e1',
        source: 'org:1',
        target: 'contract:10',
        label: '买方',
        history: false,
        evidence: 'contract_party',
      },
      {
        key: 'e2',
        source: 'org:2',
        target: 'contract:10',
        label: '买方',
        history: false,
        evidence: 'contract_party',
      },
      {
        key: 'e3',
        source: 'org:1',
        target: 'contract:10',
        label: '实际使用方',
        history: false,
        evidence: 'contract_party',
      },
    ];

    const dynamicEdges = buildDynamicEdges(rawEdges, nodes, (n) => coords.get(n.key)!);

    // 两个独立语义关系：“买方 (2)” 和 “实际使用方”
    expect(dynamicEdges.length).toBe(2);

    const buyerItem = dynamicEdges.find((e) => e.label === '买方')!;
    const endUserItem = dynamicEdges.find((e) => e.label === '实际使用方')!;

    expect(buyerItem).toBeDefined();
    expect(endUserItem).toBeDefined();
    expect(buyerItem.displayLabel).toBe('买方 (2)');
    expect(endUserItem.displayLabel).toBe('实际使用方');

    // 验证两条边的走线不重合
    expect(buyerItem.d).not.toBe(endUserItem.d);

    // 验证两个标签的绝对不遮挡
    const dist = Math.hypot(buyerItem.labelX - endUserItem.labelX, buyerItem.labelY - endUserItem.labelY);
    expect(dist).toBeGreaterThan(30);
  });

  it('同泳道纵向直连时端口分散且走线不交叉', () => {
    const fromPos = { x: 300, y: 50 };
    const toPos = { x: 300, y: 200 };

    const edge1 = calculateChanneledAdaptiveEdge(fromPos, toPos, 0, 2, '前序商机');
    const edge2 = calculateChanneledAdaptiveEdge(fromPos, toPos, 1, 2, '关联合同');

    expect(edge1.d).not.toBe(edge2.d);
    expect(edge1.labelX).not.toBe(edge2.labelX);
  });

  it('标签自适应避开卡片包围盒', () => {
    interface TestNode extends RoutingNode {
      key: string;
      children: { key: string }[];
    }

    const nodes: TestNode[] = [
      { key: 'a', children: [{ key: 'a' }] },
      { key: 'b', children: [{ key: 'b' }] },
    ];

    // 两张卡片极其接近，距离仅 20px
    const coords = new Map<string, { x: number; y: number }>([
      ['a', { x: 100, y: 100 }],
      ['b', { x: 100 + CARD_WIDTH + 20, y: 100 }],
    ]);

    const rawEdges: RelationEdge[] = [
      {
        key: 'edge-tight',
        source: 'a',
        target: 'b',
        label: '紧凑关联',
        history: false,
        evidence: 'test',
      },
    ];

    const edges = buildDynamicEdges(rawEdges, nodes, (n) => coords.get(n.key)!);
    expect(edges.length).toBe(1);

    // 标签不得骑在卡片 A 或卡片 B 上
    const label = edges[0]!;
    const labelLeft = label.labelX - label.boxWidth / 2;
    const labelRight = label.labelX + label.boxWidth / 2;

    const cardARight = 100 + CARD_WIDTH;
    const cardBLeft = 100 + CARD_WIDTH + 20;

    // 标签应在卡片外侧或两卡片之间的净空区域，或在垂直避让位置
    const insideCardA = labelLeft < cardARight && labelRight > 100 && label.labelY > 100 && label.labelY < 100 + CARD_HEIGHT;
    const insideCardB = labelLeft < cardBLeft + CARD_WIDTH && labelRight > cardBLeft && label.labelY > 100 && label.labelY < 100 + CARD_HEIGHT;

    expect(insideCardA).toBe(false);
    expect(insideCardB).toBe(false);
  });

  it('跨列连线不得穿过中间障碍卡片 (旧实现应失败)', () => {
    const { nodes, coords, rawEdges } = createThreeCardCollinearFixture();
    const edges = buildDynamicEdges(rawEdges, nodes, (n) => coords.get(n.key)!);
    expect(edges.length).toBe(1);

    const edge = edges[0]!;
    const points = parseSvgPathToPoints(edge.d);
    const obstacleBox = {
      left: 360,
      top: 60,
      right: 360 + CARD_WIDTH,
      bottom: 60 + CARD_HEIGHT,
    };

    // 连线绝不能穿过中间障碍卡片内部
    expect(polylineIntersectsBox(points, obstacleBox)).toBe(false);
  });

  it('两标签推离卡片后不得二次完全重叠 (旧实现应失败)', () => {
    const { cardNode, cardCoords, labelEdges } = createTwoLabelsCollisionFixture();
    resolveLabelCollisions(labelEdges, [cardNode], (n) => cardCoords.get(n.key)!);

    const box1 = {
      left: labelEdges[0]!.labelX - labelEdges[0]!.boxWidth / 2,
      right: labelEdges[0]!.labelX + labelEdges[0]!.boxWidth / 2,
      top: labelEdges[0]!.labelY - 9,
      bottom: labelEdges[0]!.labelY + 9,
    };
    const box2 = {
      left: labelEdges[1]!.labelX - labelEdges[1]!.boxWidth / 2,
      right: labelEdges[1]!.labelX + labelEdges[1]!.boxWidth / 2,
      top: labelEdges[1]!.labelY - 9,
      bottom: labelEdges[1]!.labelY + 9,
    };

    // 两个标签包围盒绝不能发生完全重叠
    expect(boxesIntersect(box1, box2)).toBe(false);
  });
});
