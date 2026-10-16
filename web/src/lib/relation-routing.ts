import type { RelationEdge } from '@ruiding/shared';

export const CARD_WIDTH = 210;
export const CARD_HEIGHT = 74;

export interface RoutingNode {
  key: string;
  children: { key: string }[];
}

export interface DynamicEdgeItem {
  key: string;
  keys: string[];
  source: string;
  target: string;
  label: string;
  displayLabel: string;
  evidence: string;
  history: boolean;
  d: string;
  labelX: number;
  labelY: number;
  boxWidth: number;
}

/**
 * 自适应分轨正交连线与错位标签算法
 * 解决多重边重合、买方与实际使用者是同一机构时的遮挡问题
 */
export function calculateChanneledAdaptiveEdge(
  fromPos: { x: number; y: number },
  toPos: { x: number; y: number },
  parallelIndex: number,
  parallelTotal: number,
  label: string,
) {
  const cxA = fromPos.x + CARD_WIDTH / 2;
  const cyA = fromPos.y + CARD_HEIGHT / 2;
  const cxB = toPos.x + CARD_WIDTH / 2;
  const cyB = toPos.y + CARD_HEIGHT / 2;

  const dx = cxB - cxA;
  const dy = cyB - cyA;

  const isHorizontal = Math.abs(dx) > Math.abs(dy) * 0.75;
  const boxWidth = Math.max(34, label.length * 11 + 16);

  let x1: number, y1: number, x2: number, y2: number, d: string, labelX: number, labelY: number;

  if (isHorizontal) {
    // 横向主导：左右端点相接
    const normIdx = parallelIndex - (parallelTotal - 1) / 2;
    const portOffset = parallelTotal > 1 ? normIdx * Math.min(24, 48 / (parallelTotal - 1)) : 0;
    const midXOffset = parallelTotal > 1 ? normIdx * 18 : 0;

    if (dx >= 0) {
      x1 = fromPos.x + CARD_WIDTH;
      y1 = cyA + portOffset;
      x2 = toPos.x;
      y2 = cyB + portOffset;
    } else {
      x1 = fromPos.x;
      y1 = cyA + portOffset;
      x2 = toPos.x + CARD_WIDTH;
      y2 = cyB + portOffset;
    }

    const naturalMidX = (x1 + x2) / 2;
    const midX = dx >= 0 ? naturalMidX + midXOffset : naturalMidX - midXOffset;
    const minMidX = Math.min(x1, x2) + 20;
    const maxMidX = Math.max(x1, x2) - 20;
    const clampedMidX =
      minMidX < maxMidX ? Math.max(minMidX, Math.min(maxMidX, midX)) : naturalMidX;
    const r = Math.min(8, Math.abs(x2 - x1) / 4);

    if (Math.abs(y2 - y1) <= 4 && parallelTotal === 1) {
      d = `M ${x1} ${y1} L ${x2} ${y2}`;
      labelX = naturalMidX;
      labelY = y1 - 9;
    } else {
      const sY = y2 >= y1 ? 1 : -1;
      const sX = dx >= 0 ? 1 : -1;
      d = `M ${x1} ${y1} L ${clampedMidX - sX * r} ${y1} Q ${clampedMidX} ${y1} ${clampedMidX} ${y1 + sY * r} L ${clampedMidX} ${y2 - sY * r} Q ${clampedMidX} ${y2} ${clampedMidX + sX * r} ${y2} L ${x2} ${y2}`;

      // 标签自适应错位防遮挡布局
      if (parallelTotal === 1) {
        labelX = clampedMidX;
        labelY = (y1 + y2) / 2 - 9;
      } else if (parallelTotal === 2) {
        if (parallelIndex === 0) {
          // 边0：靠近起点的水平主干
          labelX = x1 + (clampedMidX - x1) * 0.45;
          labelY = y1 - 10;
        } else {
          // 边1：靠近终点的水平主干
          labelX = clampedMidX + (x2 - clampedMidX) * 0.55;
          labelY = y2 - 10;
        }
      } else {
        const ratio = 0.2 + (parallelIndex / (parallelTotal - 1)) * 0.6;
        if (ratio < 0.45) {
          labelX = x1 + (clampedMidX - x1) * (ratio / 0.45);
          labelY = y1 - 10;
        } else if (ratio > 0.55) {
          labelX = clampedMidX + (x2 - clampedMidX) * ((ratio - 0.55) / 0.45);
          labelY = y2 - 10;
        } else {
          labelX = clampedMidX;
          labelY = (y1 + y2) / 2 - 10;
        }
      }
    }
  } else {
    // 纵向主导：上下端点相接
    const normIdx = parallelIndex - (parallelTotal - 1) / 2;
    const portOffset = parallelTotal > 1 ? normIdx * Math.min(32, 80 / (parallelTotal - 1)) : 0;
    const midYOffset = parallelTotal > 1 ? normIdx * 16 : 0;

    x1 = cxA + portOffset;
    x2 = cxB + portOffset;
    y1 = dy >= 0 ? fromPos.y + CARD_HEIGHT : fromPos.y;
    y2 = dy >= 0 ? toPos.y : toPos.y + CARD_HEIGHT;

    const naturalMidY = (y1 + y2) / 2;
    const midY = dy >= 0 ? naturalMidY + midYOffset : naturalMidY - midYOffset;
    const minMidY = Math.min(y1, y2) + 16;
    const maxMidY = Math.max(y1, y2) - 16;
    const clampedMidY =
      minMidY < maxMidY ? Math.max(minMidY, Math.min(maxMidY, midY)) : naturalMidY;
    const r = Math.min(8, Math.abs(y2 - y1) / 4);
    const sX = x2 >= x1 ? 1 : -1;
    const sY = dy >= 0 ? 1 : -1;

    if (Math.abs(x2 - x1) <= 4 && parallelTotal === 1) {
      d = `M ${x1} ${y1} L ${x2} ${y2}`;
      labelX = x1 + 14;
      labelY = naturalMidY;
    } else {
      d = `M ${x1} ${y1} L ${x1} ${clampedMidY - sY * r} Q ${x1} ${clampedMidY} ${x1 + sX * r} ${clampedMidY} L ${x2 - sX * r} ${clampedMidY} Q ${x2} ${clampedMidY} ${x2} ${clampedMidY + sY * r} L ${x2} ${y2}`;

      if (parallelTotal === 1) {
        labelX = (x1 + x2) / 2;
        labelY = clampedMidY - 9;
      } else if (parallelTotal === 2) {
        if (parallelIndex === 0) {
          labelX = x1 + 14;
          labelY = y1 + (clampedMidY - y1) * 0.45;
        } else {
          labelX = x2 + 14;
          labelY = clampedMidY + (y2 - clampedMidY) * 0.55;
        }
      } else {
        const ratio = 0.2 + (parallelIndex / (parallelTotal - 1)) * 0.6;
        if (ratio < 0.45) {
          labelX = x1 + 14;
          labelY = y1 + (clampedMidY - y1) * (ratio / 0.45);
        } else if (ratio > 0.55) {
          labelX = x2 + 14;
          labelY = clampedMidY + (y2 - clampedMidY) * ((ratio - 0.55) / 0.45);
        } else {
          labelX = (x1 + x2) / 2;
          labelY = clampedMidY - 9;
        }
      }
    }
  }

  return { d, labelX, labelY, boxWidth };
}

/**
 * 全局标签防遮挡碰撞松弛算法
 * 迭代排斥相交标签矩形，并避免标签骑在卡片边缘上
 */
export function resolveLabelCollisions<T extends RoutingNode>(
  edges: DynamicEdgeItem[],
  cardNodes: T[],
  getNodeCoords: (node: T) => { x: number; y: number },
) {
  const boxHeight = 18;
  const ITERATIONS = 4;

  for (let it = 0; it < ITERATIONS; it++) {
    for (let i = 0; i < edges.length; i++) {
      for (let j = i + 1; j < edges.length; j++) {
        const a = edges[i];
        const b = edges[j];
        if (!a || !b) continue;

        const minW = (a.boxWidth + b.boxWidth) / 2 + 8;
        const minH = boxHeight + 4;

        const dx = b.labelX - a.labelX;
        const dy = b.labelY - a.labelY;

        if (Math.abs(dx) < minW && Math.abs(dy) < minH) {
          const overlapX = minW - Math.abs(dx);
          const overlapY = minH - Math.abs(dy);

          if (overlapY <= overlapX) {
            const shift = (overlapY / 2 + 1) * (dy >= 0 ? 1 : -1);
            a.labelY -= shift;
            b.labelY += shift;
          } else {
            const shift = (overlapX / 2 + 2) * (dx >= 0 ? 1 : -1);
            a.labelX -= shift;
            b.labelX += shift;
          }
        }
      }
    }
  }

  // 防止标签侵入或贴在卡片边缘上
  for (const edge of edges) {
    for (const card of cardNodes) {
      const pos = getNodeCoords(card);
      const cardLeft = pos.x - 4;
      const cardRight = pos.x + CARD_WIDTH + 4;
      const cardTop = pos.y - 4;
      const cardBottom = pos.y + CARD_HEIGHT + 4;

      const labelLeft = edge.labelX - edge.boxWidth / 2;
      const labelRight = edge.labelX + edge.boxWidth / 2;
      const labelTop = edge.labelY - boxHeight / 2;
      const labelBottom = edge.labelY + boxHeight / 2;

      if (
        labelRight > cardLeft &&
        labelLeft < cardRight &&
        labelBottom > cardTop &&
        labelTop < cardBottom
      ) {
        const distToRight = cardRight - labelLeft;
        const distToLeft = labelRight - cardLeft;
        const distToTop = labelBottom - cardTop;
        const distToBottom = cardBottom - labelTop;

        const minDist = Math.min(distToRight, distToLeft, distToTop, distToBottom);
        if (minDist === distToRight) edge.labelX += distToRight + 4;
        else if (minDist === distToLeft) edge.labelX -= distToLeft + 4;
        else if (minDist === distToTop) edge.labelY -= distToTop + 4;
        else edge.labelY += distToBottom + 4;
      }
    }
  }
}

/**
 * 构建响应式连线与自适应防遮挡标签集合
 */
export function buildDynamicEdges<T extends RoutingNode>(
  rawEdges: RelationEdge[],
  nodes: T[],
  getNodeCoords: (node: T) => { x: number; y: number },
): DynamicEdgeItem[] {
  const owners = new Map(nodes.flatMap((n) => n.children.map((child) => [child.key, n] as const)));

  const rawPairs = new Map<string, { from: T; to: T; edges: RelationEdge[] }>();
  for (const edge of rawEdges) {
    const sourceNode = owners.get(edge.source);
    const targetNode = owners.get(edge.target);
    if (!sourceNode || !targetNode || sourceNode === targetNode) continue;

    const pairKey = [sourceNode.key, targetNode.key].sort().join(':::');
    if (!rawPairs.has(pairKey)) {
      rawPairs.set(pairKey, { from: sourceNode, to: targetNode, edges: [] });
    }
    rawPairs.get(pairKey)!.edges.push(edge);
  }

  const result: DynamicEdgeItem[] = [];

  for (const [, group] of rawPairs) {
    // 按展示节点方向与关系语义聚合
    const labelBuckets = new Map<string, RelationEdge[]>();
    for (const e of group.edges) {
      const fromNode = owners.get(e.source);
      const toNode = owners.get(e.target);
      if (!fromNode || !toNode) continue;
      const key = `${fromNode.key}->${toNode.key}::${e.label}`;
      if (!labelBuckets.has(key)) labelBuckets.set(key, []);
      labelBuckets.get(key)!.push(e);
    }

    const uniqueEdgesInPair: {
      from: T;
      to: T;
      label: string;
      displayLabel: string;
      source: string;
      target: string;
      history: boolean;
      evidence: string;
      keys: string[];
    }[] = [];

    for (const [, edges] of labelBuckets) {
      const first = edges[0];
      if (!first) continue;
      const fromNode = owners.get(first.source);
      const toNode = owners.get(first.target);
      if (!fromNode || !toNode) continue;
      const count = edges.length;
      const displayLabel = count > 1 ? `${first.label} (${count})` : first.label;
      uniqueEdgesInPair.push({
        from: fromNode,
        to: toNode,
        label: first.label,
        displayLabel,
        source: first.source,
        target: first.target,
        history: edges.every((e) => e.history),
        evidence: first.evidence,
        keys: edges.map((e) => e.key),
      });
    }

    const total = uniqueEdgesInPair.length;
    uniqueEdgesInPair.forEach((edge, idx) => {
      const fromPos = getNodeCoords(edge.from);
      const toPos = getNodeCoords(edge.to);
      const { d, labelX, labelY, boxWidth } = calculateChanneledAdaptiveEdge(
        fromPos,
        toPos,
        idx,
        total,
        edge.displayLabel,
      );
      result.push({
        key: edge.keys[0] ?? `${edge.source}-${edge.target}-${idx}`,
        keys: edge.keys,
        source: edge.source,
        target: edge.target,
        label: edge.label,
        displayLabel: edge.displayLabel,
        evidence: edge.evidence,
        history: edge.history,
        d,
        labelX,
        labelY,
        boxWidth,
      });
    });
  }

  // 全局标签防遮挡碰撞松弛
  resolveLabelCollisions(result, nodes, getNodeCoords);

  return result;
}
