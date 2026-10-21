import type { RelationGraph, RelationNode, RelationEdge, RelationEntityType } from '@ruiding/shared';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * 严格线段与矩形相交判定（AABB 与 2D 线段相交）
 * 支持可配置安全间距 margin
 */
export function segmentIntersectsBox(p1: Point, p2: Point, box: Rect, margin = 0): boolean {
  const bLeft = box.left - margin;
  const bRight = box.right + margin;
  const bTop = box.top - margin;
  const bBottom = box.bottom + margin;

  // 1. 若端点完全在矩形外部的同侧，则不相交
  if (Math.max(p1.x, p2.x) < bLeft || Math.min(p1.x, p2.x) > bRight) return false;
  if (Math.max(p1.y, p2.y) < bTop || Math.min(p1.y, p2.y) > bBottom) return false;

  // 2. 若任一端点在矩形内部（严格小于边缘），相交
  if (p1.x > bLeft && p1.x < bRight && p1.y > bTop && p1.y < bBottom) return true;
  if (p2.x > bLeft && p2.x < bRight && p2.y > bTop && p2.y < bBottom) return true;

  // 3. 正交线段相交检测
  if (p1.x === p2.x) {
    // 垂直线
    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    return p1.x > bLeft && p1.x < bRight && maxY > bTop && minY < bBottom;
  }
  if (p1.y === p2.y) {
    // 水平线
    const minX = Math.min(p1.x, p2.x);
    const maxX = Math.max(p1.x, p2.x);
    return p1.y > bTop && p1.y < bBottom && maxX > bLeft && minX < bRight;
  }

  // 4. 通用斜线（Liang-Barsky 或对边相交检测）
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;

  let t0 = 0;
  let t1 = 1;

  const checks: [number, number][] = [
    [-dx, p1.x - bLeft],
    [dx, bRight - p1.x],
    [-dy, p1.y - bTop],
    [dy, bBottom - p1.y],
  ];

  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }

  return t0 <= t1 && t1 > 0 && t0 < 1;
}

/**
 * 折线是否穿过矩形障碍
 */
export function polylineIntersectsBox(points: Point[], box: Rect, margin = 0): boolean {
  if (points.length < 2) return false;
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    if (segmentIntersectsBox(p1, p2, box, margin)) {
      return true;
    }
  }
  return false;
}

/**
 * 两个 AABB 矩形是否重叠（包含 margin）
 */
export function boxesIntersect(boxA: Rect, boxB: Rect, margin = 0): boolean {
  return (
    boxA.right + margin > boxB.left &&
    boxA.left - margin < boxB.right &&
    boxA.bottom + margin > boxB.top &&
    boxA.top - margin < boxB.bottom
  );
}

/**
 * 解析 SVG path 字符串中的折点坐标（支持 M / L / Q）
 */
export function parseSvgPathToPoints(d: string): Point[] {
  const points: Point[] = [];
  const regex = /([MLQ])\s*([-\d.]+)\s+([-\d.]+)(?:\s+([-\d.]+)\s+([-\d.]+))?/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(d)) !== null) {
    const cmd = match[1];
    if (cmd === 'M' || cmd === 'L') {
      points.push({ x: parseFloat(match[2]!), y: parseFloat(match[3]!) });
    } else if (cmd === 'Q') {
      // Q cx cy x y：推入控制点与终点
      if (match[4] && match[5]) {
        points.push({ x: parseFloat(match[4]!), y: parseFloat(match[5]!) });
      } else {
        points.push({ x: parseFloat(match[2]!), y: parseFloat(match[3]!) });
      }
    }
  }

  return points;
}

/**
 * 失败案例 1 夹具：三卡片共线，边跨越中间障碍卡片
 */
export function createThreeCardCollinearFixture() {
  const nodes = [
    { key: 'node:A', children: [{ key: 'node:A' }] },
    { key: 'node:B', children: [{ key: 'node:B' }] },
    { key: 'node:C', children: [{ key: 'node:C' }] },
  ];

  const coords = new Map<string, Point>([
    ['node:A', { x: 30, y: 60 }],
    ['node:B', { x: 360, y: 60 }], // 障碍卡片：[360, 570] x [60, 134]
    ['node:C', { x: 690, y: 60 }],
  ]);

  const rawEdges: RelationEdge[] = [
    {
      key: 'edge:A-C',
      source: 'node:A',
      target: 'node:C',
      label: '跨越关联',
      history: false,
      evidence: 'test',
    },
  ];

  return { nodes, coords, rawEdges };
}

/**
 * 失败案例 2 夹具：两个标签在卡片避让后二次完全重叠
 */
export function createTwoLabelsCollisionFixture() {
  const cardNode = { key: 'card:root', children: [{ key: 'card:root' }] };
  const cardCoords = new Map<string, Point>([['card:root', { x: 0, y: 0 }]]);

  // 两条假定靠近卡片上边缘的标签
  const labelEdges = [
    {
      key: 'edge:1',
      keys: ['edge:1'],
      source: 'a',
      target: 'b',
      label: '标签一',
      displayLabel: '标签一',
      evidence: 'test',
      history: false,
      d: 'M 0 0 L 100 0',
      labelX: 105,
      labelY: -1,
      boxWidth: 80,
    },
    {
      key: 'edge:2',
      keys: ['edge:2'],
      source: 'c',
      target: 'd',
      label: '标签二',
      displayLabel: '标签二',
      evidence: 'test',
      history: false,
      d: 'M 0 20 L 100 20',
      labelX: 105,
      labelY: 21,
      boxWidth: 80,
    },
  ];

  return { cardNode, cardCoords, labelEdges };
}

/**
 * 与用户全景图截图同拓扑的合成业务关系图（完全虚构无真实数据）
 */
export function createScreenshotTopologyGraph(): RelationGraph {
  const rootKey = 'contract:101';
  const nodes: RelationNode[] = [
    // 泳道 0: 客户机构
    {
      key: 'organization_unit:1',
      id: '1',
      type: 'organization_unit',
      label: '前沿生物技术研究所',
      status: 'active',
      history: false,
    },
    // 泳道 1: 商机与跟进活动 (15 条聚合操作记录/跟进活动)
    {
      key: 'opportunity:201',
      id: '201',
      type: 'opportunity',
      label: '超低温冷冻设备采购商机',
      status: 'won',
      history: false,
    },
    ...Array.from({ length: 15 }, (_, i) => ({
      key: `audit_log:${300 + i}`,
      id: `${300 + i}`,
      type: 'audit_log' as RelationEntityType,
      label: `业务操作审计 #${i + 1}`,
      status: 'recorded',
      history: false,
    })),
    // 泳道 3: 产品
    {
      key: 'product:401',
      id: '401',
      type: 'product',
      label: '超分辨低温成像仪 Model-X',
      status: 'active',
      history: false,
    },
    // 泳道 4: 合同、明细、回款期次、利润
    {
      key: rootKey,
      id: '101',
      type: 'contract',
      label: '设备销售合同 RD-2026-009',
      status: 'executing',
      history: false,
    },
    {
      key: 'contract_item:501',
      id: '501',
      type: 'contract_item',
      label: '合同明细: 主机系统 1台',
      status: 'active',
      history: false,
    },
    {
      key: 'payment_installment:601',
      id: '601',
      type: 'payment_installment',
      label: '首付款期次 (50%)',
      status: 'received',
      history: false,
    },
    {
      key: 'monthly_profit:701',
      id: '701',
      type: 'monthly_profit',
      label: '2026-09 月度利润确认',
      status: 'confirmed',
      history: false,
    },
    // 泳道 5: 发货单与交付明细
    {
      key: 'delivery_order:801',
      id: '801',
      type: 'delivery_order',
      label: '出库发货单 DL-2026-042',
      status: 'delivered',
      history: false,
    },
    {
      key: 'delivery_item:901',
      id: '901',
      type: 'delivery_item',
      label: '发货明细: 主机主机箱',
      status: 'signed',
      history: false,
    },
  ];

  const edges: RelationEdge[] = [
    // 机构与合同：买方、实际使用方（双重平行关系）
    {
      key: 'e:org-contract-buyer',
      source: 'organization_unit:1',
      target: rootKey,
      label: '买方',
      history: false,
      evidence: 'contract_party',
    },
    {
      key: 'e:org-contract-user',
      source: 'organization_unit:1',
      target: rootKey,
      label: '实际使用方',
      history: false,
      evidence: 'contract_party',
    },
    // 商机与合同
    {
      key: 'e:opp-contract',
      source: 'opportunity:201',
      target: rootKey,
      label: '成交商机',
      history: false,
      evidence: 'contract_opportunity',
    },
    // 商机与产品
    {
      key: 'e:opp-product',
      source: 'opportunity:201',
      target: 'product:401',
      label: '意向产品',
      history: false,
      evidence: 'opportunity_product',
    },
    // 15条审计日志连向合同或商机
    ...Array.from({ length: 15 }, (_, i) => ({
      key: `e:audit-${i}`,
      source: `audit_log:${300 + i}`,
      target: i % 2 === 0 ? rootKey : 'opportunity:201',
      label: '操作记录',
      history: false,
      evidence: 'audit_log',
    })),
    // 合同与明细
    {
      key: 'e:contract-item',
      source: rootKey,
      target: 'contract_item:501',
      label: '合同明细',
      history: false,
      evidence: 'contract_item',
    },
    // 合同明细与产品（跨列关联）
    {
      key: 'e:item-product',
      source: 'contract_item:501',
      target: 'product:401',
      label: '标的产品',
      history: false,
      evidence: 'contract_item_product',
    },
    // 合同与回款
    {
      key: 'e:contract-installment',
      source: rootKey,
      target: 'payment_installment:601',
      label: '应收期次',
      history: false,
      evidence: 'contract_party',
    },
    // 合同与利润
    {
      key: 'e:contract-profit',
      source: rootKey,
      target: 'monthly_profit:701',
      label: '毛利结算',
      history: false,
      evidence: 'monthly_profit',
    },
    // 合同与发货单
    {
      key: 'e:contract-delivery',
      source: rootKey,
      target: 'delivery_order:801',
      label: '履行发货',
      history: false,
      evidence: 'delivery_order',
    },
    // 发货单与发货明细
    {
      key: 'e:delivery-item',
      source: 'delivery_order:801',
      target: 'delivery_item:901',
      label: '出库清单',
      history: false,
      evidence: 'delivery_receipt_item',
    },
    // 合同明细同时被发货明细引用：主干模式仍应折叠明细，不能因侧支而保留中间卡。
    {
      key: 'e:item-delivery-item',
      source: 'delivery_item:901',
      target: 'contract_item:501',
      label: '合同交付明细',
      history: false,
      evidence: 'delivery_item.contract_item_id',
    },
  ];

  return {
    root: rootKey,
    nodes,
    edges,
    more: [],
  };
}

/**
 * 性能压测虚构图生成器 (100节点/300边，200节点/600边)
 */
export function createBenchmarkGraph(nodeCount: number, edgeCount: number): RelationGraph {
  const rootKey = 'node:0';
  const entityTypes: RelationEntityType[] = [
    'organization_unit',
    'opportunity',
    'supplier',
    'product',
    'contract',
    'delivery_order',
  ];

  const nodes: RelationNode[] = Array.from({ length: nodeCount }, (_, i) => {
    const type = entityTypes[i % entityTypes.length]!;
    return {
      key: `node:${i}`,
      id: `${i}`,
      type,
      label: `实体 #${i} (${type})`,
      status: 'active',
      history: false,
    };
  });

  const edges: RelationEdge[] = [];
  for (let i = 0; i < edgeCount; i++) {
    const s = i % nodeCount;
    const t = (i * 7 + 1) % nodeCount;
    if (s === t) continue;
    edges.push({
      key: `edge:${i}`,
      source: `node:${s}`,
      target: `node:${t}`,
      label: `关联关系 #${i % 6}`,
      history: i % 10 === 0,
      evidence: 'benchmark_link',
    });
  }

  return {
    root: rootKey,
    nodes,
    edges,
    more: [],
  };
}
