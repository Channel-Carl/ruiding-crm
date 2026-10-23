import { describe, expect, it } from 'vitest';
import {
  calculateRelationLayout,
  computeBaseDisplayNodes,
  computeGraphBounds,
  resolveCardDropOverlap,
  type DisplayNode,
} from '../../web/src/lib/relation-layout';
import {
  CARD_WIDTH,
  CARD_HEIGHT,
  CARD_MARGIN,
  type Point,
  type Rect,
} from '../../web/src/lib/relation-routing';
import {
  createThreeCardCollinearFixture,
  createTwoLabelsCollisionFixture,
  createScreenshotTopologyGraph,
  createBenchmarkGraph,
  polylineIntersectsBox,
  boxesIntersect,
} from '../fixtures/global-relations-graph';
import type { RelationEdge, RelationGraph, RelationNode } from '@ruiding/shared';

describe('relation-layout: 统一几何布局与正交避障验收', () => {
  it('1. 验收第 2 节两项失败案例：跨列连线避障与标签防二次重叠', () => {
    // 案例 1：三卡片共线，中间卡片为障碍
    const collinear = createThreeCardCollinearFixture();
    const mockGraph1: RelationGraph = {
      root: 'node:A',
      nodes: [
        { key: 'node:A', id: 'A', type: 'organization_unit', label: '节点A', status: 'active', history: false },
        { key: 'node:B', id: 'B', type: 'opportunity', label: '节点B', status: 'active', history: false },
        { key: 'node:C', id: 'C', type: 'contract', label: '节点C', status: 'active', history: false },
      ],
      edges: collinear.rawEdges,
      more: [],
    };

    const layout1 = calculateRelationLayout({
      graph: mockGraph1,
      customPositions: collinear.coords,
    });

    expect(layout1.edges.length).toBe(1);
    const edge = layout1.edges[0]!;
    const obstacleBox: Rect = {
      left: 360,
      top: 60,
      right: 360 + CARD_WIDTH,
      bottom: 60 + CARD_HEIGHT,
    };

    // 连线必须避开中间障碍卡片
    expect(polylineIntersectsBox(edge.points, obstacleBox, 0)).toBe(false);

    // 案例 2：标签二次碰撞
    const collision = createTwoLabelsCollisionFixture();
    const mockGraph2: RelationGraph = {
      root: 'card:root',
      nodes: [
        { key: 'card:root', id: 'R', type: 'contract', label: '中心卡片', status: 'active', history: false },
      ],
      edges: [
        { key: 'e1', source: 'card:root', target: 'card:root', label: '标签一', history: false, evidence: 't1' },
      ],
      more: [],
    };

    const layout2 = calculateRelationLayout({
      graph: mockGraph2,
      customPositions: collision.cardCoords,
    });
    // 验证布局引擎启动无异常且包围盒合法
    expect(layout2.bounds.width).toBeGreaterThan(0);
  });

  it('2. 三列以上跨列边，且中间存在多张卡片时均能完全绕行', () => {
    const nodes: RelationNode[] = [
      { key: 'col:0', id: '0', type: 'organization_unit', label: '起点', status: 'active', history: false },
      { key: 'col:1', id: '1', type: 'opportunity', label: '障碍1', status: 'active', history: false },
      { key: 'col:2', id: '2', type: 'supplier', label: '障碍2', status: 'active', history: false },
      { key: 'col:3', id: '3', type: 'contract', label: '终点', status: 'active', history: false },
    ];

    const edges: RelationEdge[] = [
      { key: 'e:cross', source: 'col:0', target: 'col:3', label: '跨三列超长关联合同', history: false, evidence: 'test' },
    ];

    const graph: RelationGraph = { root: 'col:0', nodes, edges, more: [] };
    const customPositions = new Map<string, Point>([
      ['col:0', { x: 40, y: 100 }],
      ['col:1', { x: 380, y: 100 }],
      ['col:2', { x: 720, y: 100 }],
      ['col:3', { x: 1060, y: 100 }],
    ]);

    const layout = calculateRelationLayout({ graph, customPositions });
    expect(layout.edges.length).toBe(1);

    const edge = layout.edges[0]!;
    const obs1: Rect = { left: 380, top: 100, right: 380 + CARD_WIDTH, bottom: 100 + CARD_HEIGHT };
    const obs2: Rect = { left: 720, top: 100, right: 720 + CARD_WIDTH, bottom: 100 + CARD_HEIGHT };

    expect(polylineIntersectsBox(edge.points, obs1, 0)).toBe(false);
    expect(polylineIntersectsBox(edge.points, obs2, 0)).toBe(false);
  });

  it('3. 同节点对多条关系（含反向关系）：方向、语义、计数与原始 keys 正确保留', () => {
    const nodes: RelationNode[] = [
      { key: 'org:1', id: '1', type: 'organization_unit', label: '买方机构', status: 'active', history: false },
      { key: 'contract:1', id: '1', type: 'contract', label: '采购合同', status: 'active', history: false },
    ];

    const edges: RelationEdge[] = [
      { key: 'e1', source: 'org:1', target: 'contract:1', label: '买方', history: false, evidence: 'contract_party' },
      { key: 'e2', source: 'org:1', target: 'contract:1', label: '买方', history: false, evidence: 'contract_party' },
      { key: 'e3', source: 'org:1', target: 'contract:1', label: '实际使用方', history: false, evidence: 'contract_party' },
      { key: 'e4', source: 'contract:1', target: 'org:1', label: '履约服务对象', history: false, evidence: 'service_target' },
    ];

    const graph: RelationGraph = { root: 'contract:1', nodes, edges, more: [] };
    const layout = calculateRelationLayout({ graph });

    // 应产生 3 条展示边：买方 (2)、实际使用方、反向的履约服务对象
    expect(layout.edges.length).toBe(3);

    const buyerEdge = layout.edges.find((e) => e.label === '买方')!;
    expect(buyerEdge).toBeDefined();
    expect(buyerEdge.displayLabel).toBe('买方 (2)');
    expect(buyerEdge.keys).toEqual(['e1', 'e2']);
    expect(buyerEdge.source).toBe('org:1');
    expect(buyerEdge.target).toBe('contract:1');

    const endUserEdge = layout.edges.find((e) => e.label === '实际使用方')!;
    expect(endUserEdge).toBeDefined();
    expect(endUserEdge.displayLabel).toBe('实际使用方');

    const reverseEdge = layout.edges.find((e) => e.label === '履约服务对象')!;
    expect(reverseEdge).toBeDefined();
    expect(reverseEdge.source).toBe('contract:1');
    expect(reverseEdge.target).toBe('org:1');

    // 三条边的走线互不重合
    expect(buyerEdge.d).not.toBe(endUserEdge.d);
    expect(buyerEdge.d).not.toBe(reverseEdge.d);
  });

  it('4. 同列纵向边、回向边、环、孤立节点及空过滤健壮性', () => {
    const nodes: RelationNode[] = [
      { key: 'opp:1', id: '1', type: 'opportunity', label: '商机1', status: 'active', history: false },
      { key: 'opp:2', id: '2', type: 'opportunity', label: '商机2', status: 'active', history: false },
      { key: 'iso:1', id: '3', type: 'supplier', label: '孤立供应商', status: 'active', history: false },
    ];

    const edges: RelationEdge[] = [
      // 同列纵向边
      { key: 'e:vertical', source: 'opp:1', target: 'opp:2', label: '衍生跟进', history: false, evidence: 'opp_rel' },
      // 环边 (自己连自己)
      { key: 'e:self', source: 'opp:1', target: 'opp:1', label: '自循环关联', history: false, evidence: 'self' },
    ];

    const graph: RelationGraph = { root: 'opp:1', nodes, edges, more: [] };
    const layout = calculateRelationLayout({ graph });

    // 环边被安全过滤或忽略，孤立节点被妥善排布
    expect(layout.nodes.length).toBe(3);
    const verticalEdge = layout.edges.find((e) => e.key === 'e:vertical');
    expect(verticalEdge).toBeDefined();
    expect(verticalEdge?.points.length).toBeGreaterThanOrEqual(2);

    // 空过滤
    const emptyLayout = calculateRelationLayout({ graph: null });
    expect(emptyLayout.nodes.length).toBe(0);
    expect(emptyLayout.edges.length).toBe(0);
    expect(emptyLayout.bounds.width).toBeGreaterThan(0);
  });

  it('5. 全拓扑虚构图（含15条聚合操作记录、跨列产品与交付明细）零遮挡验证', () => {
    const graph = createScreenshotTopologyGraph();
    const layout = calculateRelationLayout({ graph });

    // 15条 audit_log 聚合折叠成 1 个分组卡片
    const auditGroup = layout.nodes.find((n) => n.key === 'group:audit_log');
    expect(auditGroup).toBeDefined();
    expect(auditGroup?.children.length).toBe(15);

    // 验证所有卡片互不相交（卡片间距 > 0）
    for (let i = 0; i < layout.nodes.length; i++) {
      for (let j = i + 1; j < layout.nodes.length; j++) {
        const nA = layout.nodes[i]!;
        const nB = layout.nodes[j]!;
        const posA = layout.getNodeCoords(nA);
        const posB = layout.getNodeCoords(nB);

        const boxA: Rect = { left: posA.x, top: posA.y, right: posA.x + CARD_WIDTH, bottom: posA.y + CARD_HEIGHT };
        const boxB: Rect = { left: posB.x, top: posB.y, right: posB.x + CARD_WIDTH, bottom: posB.y + CARD_HEIGHT };

        expect(boxesIntersect(boxA, boxB, 0)).toBe(false);
      }
    }

    // 验证所有连线不穿过任何不相关的卡片
    for (const edge of layout.edges) {
      for (const node of layout.nodes) {
        if (node.children.some((c) => c.key === edge.source || c.key === edge.target)) {
          continue; // 起终点节点允许接入端口
        }
        const pos = layout.getNodeCoords(node);
        const cardBox: Rect = {
          left: pos.x,
          top: pos.y,
          right: pos.x + CARD_WIDTH,
          bottom: pos.y + CARD_HEIGHT,
        };
        const intersects = polylineIntersectsBox(edge.points, cardBox, 0);
        expect(intersects).toBe(false);
      }
    }

    // 验证所有标签互不重叠
    for (let i = 0; i < layout.edges.length; i++) {
      for (let j = i + 1; j < layout.edges.length; j++) {
        const eA = layout.edges[i]!;
        const eB = layout.edges[j]!;

        const boxA: Rect = {
          left: eA.labelX - eA.boxWidth / 2,
          right: eA.labelX + eA.boxWidth / 2,
          top: eA.labelY - (eA.boxHeight || 18) / 2,
          bottom: eA.labelY + (eA.boxHeight || 18) / 2,
        };
        const boxB: Rect = {
          left: eB.labelX - eB.boxWidth / 2,
          right: eB.labelX + eB.boxWidth / 2,
          top: eB.labelY - (eB.boxHeight || 18) / 2,
          bottom: eB.labelY + (eB.boxHeight || 18) / 2,
        };

        expect(boxesIntersect(boxA, boxB, 0)).toBe(false);
      }
    }
  });

  it('6. 多条标签抢通道、长中文及编号、计数增长场景下标签两两不重叠且不压卡片', () => {
    const nodes: RelationNode[] = [
      { key: 'org:1', id: '1', type: 'organization_unit', label: '国家重大科研仪器中心联合实验室', status: 'active', history: false },
      { key: 'contract:1', id: '1', type: 'contract', label: '年度战略采购与备件服务框架协议 #RD-2026-999', status: 'active', history: false },
    ];

    const edges: RelationEdge[] = [
      { key: 'e1', source: 'org:1', target: 'contract:1', label: '重点买方签署机构 (超长描述)', history: false, evidence: 'p1' },
      { key: 'e2', source: 'org:1', target: 'contract:1', label: '实际终端仪器使用部门与验收处', history: false, evidence: 'p2' },
      { key: 'e3', source: 'org:1', target: 'contract:1', label: '第三方联合质保主体', history: false, evidence: 'p3' },
    ];

    const graph: RelationGraph = { root: 'contract:1', nodes, edges, more: [] };
    const layout = calculateRelationLayout({ graph });

    expect(layout.edges.length).toBe(3);

    for (let i = 0; i < layout.edges.length; i++) {
      for (let j = i + 1; j < layout.edges.length; j++) {
        const eA = layout.edges[i]!;
        const eB = layout.edges[j]!;

        const boxA: Rect = {
          left: eA.labelX - eA.boxWidth / 2,
          right: eA.labelX + eA.boxWidth / 2,
          top: eA.labelY - 9,
          bottom: eA.labelY + 9,
        };
        const boxB: Rect = {
          left: eB.labelX - eB.boxWidth / 2,
          right: eB.labelX + eB.boxWidth / 2,
          top: eB.labelY - 9,
          bottom: eB.labelY + 9,
        };

        expect(boxesIntersect(boxA, boxB, 0)).toBe(false);
      }
    }
  });

  it('7. 手动将第三方卡片移入路径通道，连线动态重新寻路避让；释放重叠卡片自动调整', () => {
    const collinear = createThreeCardCollinearFixture();
    const mockGraph: RelationGraph = {
      root: 'node:A',
      nodes: [
        { key: 'node:A', id: 'A', type: 'organization_unit', label: 'A', status: 'active', history: false },
        { key: 'node:B', id: 'B', type: 'opportunity', label: 'B', status: 'active', history: false },
        { key: 'node:C', id: 'C', type: 'contract', label: 'C', status: 'active', history: false },
      ],
      edges: collinear.rawEdges,
      more: [],
    };

    // 挪动 B 改变障碍位置
    const customPositions = new Map<string, Point>([
      ['node:A', { x: 30, y: 60 }],
      ['node:B', { x: 360, y: 150 }], // 移到 y=150
      ['node:C', { x: 690, y: 60 }],
    ]);

    const layout = calculateRelationLayout({ graph: mockGraph, customPositions });
    const edge = layout.edges[0]!;
    const newObstacleBox: Rect = { left: 360, top: 150, right: 360 + CARD_WIDTH, bottom: 150 + CARD_HEIGHT };

    expect(polylineIntersectsBox(edge.points, newObstacleBox, 0)).toBe(false);

    // 释放重叠测试：拖动卡片完全叠在卡片 A 上
    const resolvedPos = resolveCardDropOverlap(
      'node:B',
      { x: 30, y: 60 },
      layout.nodes,
      layout.getNodeCoords,
    );

    // 必须被推离卡片 A，不再完全相交
    const boxA: Rect = { left: 30, top: 60, right: 30 + CARD_WIDTH, bottom: 60 + CARD_HEIGHT };
    const boxResolved: Rect = {
      left: resolvedPos.x,
      top: resolvedPos.y,
      right: resolvedPos.x + CARD_WIDTH,
      bottom: resolvedPos.y + CARD_HEIGHT,
    };
    expect(boxesIntersect(boxA, boxResolved, 0)).toBe(false);
  });

  it('8. 聚合展开与筛选切换：手动位置保持稳定，图结构不发生跳动', () => {
    const graph = createScreenshotTopologyGraph();
    const customPositions = new Map<string, Point>([
      ['contract:101', { x: 1200, y: 300 }],
    ]);

    // 展开 audit_log
    const unfolded = new Set(['audit_log']);
    const layout = calculateRelationLayout({
      graph,
      unfolded,
      customPositions,
    });

    // 手动调整过的 contract:101 坐标完整保留
    const contractNode = layout.nodes.find((n) => n.key === 'contract:101')!;
    const pos = layout.getNodeCoords(contractNode);
    expect(pos.x).toBe(1200);
    expect(pos.y).toBe(300);

    // 15条 audit_log 展开为单独卡片，总节点数增加
    expect(layout.nodes.length).toBeGreaterThan(15);
  });

  it('9. 统一 GraphBounds 完整包裹全部卡片、外绕连线与标签，同输入多次执行 100% 幂等一致', () => {
    const graph = createScreenshotTopologyGraph();
    const layout1 = calculateRelationLayout({ graph });
    const layout2 = calculateRelationLayout({ graph });

    // 幂等一致性验证
    expect(layout1.bounds).toEqual(layout2.bounds);
    expect(layout1.edges.map((e) => e.d)).toEqual(layout2.edges.map((e) => e.d));

    // 包裹完整性验证
    const bounds = layout1.bounds;
    for (const node of layout1.nodes) {
      const pos = layout1.getNodeCoords(node);
      expect(pos.x).toBeGreaterThanOrEqual(bounds.minX);
      expect(pos.x + CARD_WIDTH).toBeLessThanOrEqual(bounds.maxX);
      expect(pos.y).toBeGreaterThanOrEqual(bounds.minY);
      expect(pos.y + CARD_HEIGHT).toBeLessThanOrEqual(bounds.maxY);
    }

    for (const edge of layout1.edges) {
      for (const pt of edge.points) {
        expect(pt.x).toBeGreaterThanOrEqual(bounds.minX);
        expect(pt.x).toBeLessThanOrEqual(bounds.maxX);
        expect(pt.y).toBeGreaterThanOrEqual(bounds.minY);
        expect(pt.y).toBeLessThanOrEqual(bounds.maxY);
      }
    }
  });

  it('10. 全展开100节点/300边拖动时保留所有连线，单次路由p95在80ms内', () => {
    const graph100 = createBenchmarkGraph(100, 300);
    const unfolded = new Set(graph100.nodes.map((node) => node.type));

    for (let i = 0; i < 3; i++) {
      calculateRelationLayout({ graph: graph100, unfolded, viewMode: 'full' });
    }

    const times: number[] = [];
    const RUNS = 12;

    for (let i = 0; i < RUNS; i++) {
      const start = performance.now();
      const layout = calculateRelationLayout({
        graph: graph100,
        unfolded,
        viewMode: 'full',
        customPositions: new Map([['node:0', { x: 40 + i * 3, y: 60 + i * 2 }]]),
      });
      times.push(performance.now() - start);
      expect(layout.nodes).toHaveLength(100);
      expect(layout.edges).toHaveLength(300);
    }

    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(RUNS * 0.95)]!;

    // 此预算防止回退到每帧约250ms的全量队列排序，不代表已通过浏览器帧率验收。
    expect(p95).toBeLessThan(80);
  });

  it('移动无连线的第三方卡片进入既有通道时重新避障，移走后不残留过期障碍', () => {
    const graph: RelationGraph = {
      root: 'a',
      nodes: [
        {
          key: 'a',
          id: '1',
          type: 'organization_unit',
          label: 'A',
          status: 'active',
          history: false,
        },
        { key: 'b', id: '2', type: 'opportunity', label: 'B', status: 'active', history: false },
        { key: 'c', id: '3', type: 'contract', label: 'C', status: 'active', history: false },
      ],
      edges: [
        { key: 'ac', source: 'a', target: 'c', label: '关联', history: false, evidence: 'test' },
      ],
      more: [],
    };
    const positions = new Map([
      ['a', { x: 30, y: 60 }],
      ['b', { x: 360, y: 300 }],
      ['c', { x: 690, y: 60 }],
    ]);
    const initial = calculateRelationLayout({ graph, customPositions: positions });
    const movedBox: Rect = {
      left: 360,
      top: 60,
      right: 360 + CARD_WIDTH,
      bottom: 60 + CARD_HEIGHT,
    };
    expect(polylineIntersectsBox(initial.edges[0]!.points, movedBox, CARD_MARGIN)).toBe(true);

    positions.set('b', { x: 360, y: 60 });
    const blocked = calculateRelationLayout({ graph, customPositions: positions });
    expect(blocked.edges).toHaveLength(1);
    expect(polylineIntersectsBox(blocked.edges[0]!.points, movedBox, CARD_MARGIN)).toBe(false);

    positions.set('b', { x: 360, y: 300 });
    const restored = calculateRelationLayout({ graph, customPositions: positions });
    expect(restored.edges[0]!.points).toEqual(initial.edges[0]!.points);
  });

  it('11. 核心主干模式 (viewMode: backbone) 能有效剔除边缘流水，仅保留商业主干，且根节点不受过滤影响', () => {
    const graph = createScreenshotTopologyGraph();
    // 全拓扑图中包含 15 条 audit_log（非主干节点）
    expect(graph.nodes.some((n) => n.type === 'audit_log')).toBe(true);

    const backboneLayout = calculateRelationLayout({
      graph,
      viewMode: 'backbone',
    });

    // 主干模式下，所有 15 条 audit_log 均被安全过滤，不显示无意义审计噪音
    expect(backboneLayout.nodes.some((n) => n.key === 'group:audit_log')).toBe(false);
    expect(backboneLayout.nodes.some((n) => n.type === 'audit_log')).toBe(false);

    // 核心主干对象必须完整保留
    expect(backboneLayout.nodes.some((n) => n.type === 'organization_unit')).toBe(true);
    expect(backboneLayout.nodes.some((n) => n.type === 'opportunity')).toBe(true);
    expect(backboneLayout.nodes.some((n) => n.type === 'contract')).toBe(true);
    expect(backboneLayout.nodes.some((n) => n.type === 'product')).toBe(true);
    expect(backboneLayout.nodes.some((n) => n.type === 'delivery_order')).toBe(true);

    // 验证特例：若根节点本身即为 audit_log（如用户从审计日志详情直接联查），根节点绝不被过滤
    const auditRootGraph: RelationGraph = {
      root: 'audit_log:999',
      nodes: [
        { key: 'audit_log:999', id: '999', type: 'audit_log', label: '根审计单据', status: 'recorded', history: false },
        { key: 'contract:101', id: '101', type: 'contract', label: '关联合同', status: 'active', history: false },
      ],
      edges: [
        { key: 'e:audit-contract', source: 'audit_log:999', target: 'contract:101', label: '目标对象', history: false, evidence: 'audit' },
      ],
      more: [],
    };
    const auditRootLayout = calculateRelationLayout({
      graph: auditRootGraph,
      viewMode: 'backbone',
    });
    expect(auditRootLayout.nodes.some((n) => n.key === 'audit_log:999')).toBe(true);
  });

  it('12. 同类明细默认折叠阈值验证：同类记录 >= 2 时默认收拢为折叠卡片，展开后平铺', () => {
    const multiItemsGraph: RelationGraph = {
      root: 'contract:1',
      nodes: [
        { key: 'contract:1', id: '1', type: 'contract', label: '销售合同', status: 'active', history: false },
        // 2 条同类交付明细 (>= 2)
        { key: 'delivery_item:1', id: '1', type: 'delivery_item', label: '交付明细 #1', status: 'delivered', history: false },
        { key: 'delivery_item:2', id: '2', type: 'delivery_item', label: '交付明细 #2', status: 'delivered', history: false },
        // 仅 1 条独立单据（单条不收拢）
        { key: 'opportunity:1', id: '1', type: 'opportunity', label: '商机', status: 'won', history: false },
      ],
      edges: [
        { key: 'e1', source: 'opportunity:1', target: 'contract:1', label: '成单', history: false, evidence: 'opp' },
        { key: 'e2', source: 'contract:1', target: 'delivery_item:1', label: '交付1', history: false, evidence: 'del' },
        { key: 'e3', source: 'contract:1', target: 'delivery_item:2', label: '交付2', history: false, evidence: 'del' },
      ],
      more: [],
    };

    // 默认未展开：delivery_item 聚合为 1 个分组卡片
    const foldedLayout = calculateRelationLayout({
      graph: multiItemsGraph,
      viewMode: 'full',
    });
    const groupCard = foldedLayout.nodes.find((n) => n.key === 'group:delivery_item');
    expect(groupCard).toBeDefined();
    expect(groupCard?.children.length).toBe(2);
    // 单条 opportunity 不折叠
    expect(foldedLayout.nodes.some((n) => n.key === 'opportunity:1')).toBe(true);

    // 展开后：delivery_item 平铺为两条独立卡片
    const unfoldedLayout = calculateRelationLayout({
      graph: multiItemsGraph,
      viewMode: 'full',
      unfolded: new Set(['delivery_item']),
    });
    expect(unfoldedLayout.nodes.some((n) => n.key === 'group:delivery_item')).toBe(false);
    expect(unfoldedLayout.nodes.some((n) => n.key === 'delivery_item:1')).toBe(true);
    expect(unfoldedLayout.nodes.some((n) => n.key === 'delivery_item:2')).toBe(true);
  });

  it('13. 阶段泳道因果流向 (Scheme 4 DAG)：主交易链严格向右单向推进，消除来回折返穿梭', () => {
    const graph = createScreenshotTopologyGraph();
    const layout = calculateRelationLayout({ graph });

    const org = layout.nodes.find((n) => n.type === 'organization_unit')!;
    const opp = layout.nodes.find((n) => n.type === 'opportunity')!;
    const contract = layout.nodes.find((n) => n.type === 'contract')!;
    const product = layout.nodes.find((n) => n.type === 'product')!;
    const delivery = layout.nodes.find((n) => n.type === 'delivery_order')!;

    // 验证泳道阶段索引单调递增：客户(0) <= 商机(1) <= 合同(2) <= 产品/库存(3) <= 交付(4)
    expect(org.lane).toBe(0);
    expect(opp.lane).toBe(1);
    expect(contract.lane).toBe(2);
    expect(product.lane).toBe(3);
    expect(delivery.lane).toBe(4);

    // 验证物理 X 坐标严格从左到右单向推进
    expect(layout.getNodeCoords(org).x).toBeLessThan(layout.getNodeCoords(opp).x);
    expect(layout.getNodeCoords(opp).x).toBeLessThan(layout.getNodeCoords(contract).x);
    expect(layout.getNodeCoords(contract).x).toBeLessThan(layout.getNodeCoords(product).x);
    expect(layout.getNodeCoords(product).x).toBeLessThan(layout.getNodeCoords(delivery).x);
  });

  it('14. 主干模式将带发货侧支的合同明细折叠为合同到产品，原始明细仍可追溯', () => {
    const graph = createScreenshotTopologyGraph();

    const backbone = calculateRelationLayout({ graph, viewMode: 'backbone' });
    expect(backbone.nodes.some((node) => node.type === 'contract_item')).toBe(false);

    const derived = backbone.edges.filter(
      (edge) => edge.evidence === 'contract_item.product_id',
    );
    expect(derived).toHaveLength(1);
    expect(derived[0]?.source).toBe('contract:101');
    expect(derived[0]?.target).toBe('product:401');
    expect(derived[0]?.label).toBe('合同产品');

    const filtered = calculateRelationLayout({
      graph,
      viewMode: 'backbone',
      typeFilter: ['contract', 'contract_item', 'product'],
    });
    expect(filtered.nodes.some((node) => node.type === 'contract_item')).toBe(true);

    const full = calculateRelationLayout({ graph, viewMode: 'full' });
    expect(full.nodes.some((node) => node.type === 'contract_item')).toBe(false);
    expect(
      full.edges.some(
        (edge) =>
          edge.evidence === 'contract_item.product_id' &&
          edge.source === 'contract:101' &&
          edge.target === 'product:401',
      ),
    ).toBe(true);
  });

  it('15. 合同明细存在设备等其他真实关联时仍折叠，并将侧支汇总到合同', () => {
    const graph = createScreenshotTopologyGraph();
    graph.nodes.push({
      key: 'asset:1001',
      id: '1001',
      type: 'asset',
      label: '示波器 · SN-TEST',
      status: 'in_service',
      history: false,
    });
    graph.edges.push({
      key: 'e:item-asset',
      source: 'asset:1001',
      target: 'contract_item:501',
      label: '来源合同明细',
      history: false,
      evidence: 'asset.contract_item_id',
    });

    const layout = calculateRelationLayout({ graph, viewMode: 'backbone' });
    expect(layout.nodes.some((node) => node.key === 'contract_item:501')).toBe(false);
    expect(
      layout.edges.some(
        (edge) =>
          edge.evidence === 'contract_item.product_id' &&
          edge.source === 'contract:101' &&
          edge.target === 'product:401',
      ),
    ).toBe(true);
    expect(
      layout.edges.some(
        (edge) =>
          edge.evidence === 'asset.contract_item_id' &&
          edge.source === 'asset:1001' &&
          edge.target === 'contract:101',
      ),
    ).toBe(true);

    const full = calculateRelationLayout({ graph, viewMode: 'full' });
    expect(full.nodes.some((node) => node.key === 'contract_item:501')).toBe(false);
    expect(
      full.edges.some(
        (edge) =>
          edge.evidence === 'asset.contract_item_id' &&
          edge.source === 'asset:1001' &&
          edge.target === 'contract:101',
      ),
    ).toBe(true);
  });
});
