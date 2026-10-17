import type { RelationEdge } from '@ruiding/shared';

export const CARD_WIDTH = 210;
export const CARD_HEIGHT = 74;
export const CARD_MARGIN = 14;
export const LABEL_HEIGHT = 18;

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
  points: Point[];
  labelX: number;
  labelY: number;
  boxWidth: number;
  boxHeight: number;
}

/**
 * 严格线段与矩形相交测试
 */
export function isSegmentIntersectingBox(p1: Point, p2: Point, box: Rect, margin = 0): boolean {
  const bLeft = box.left - margin;
  const bRight = box.right + margin;
  const bTop = box.top - margin;
  const bBottom = box.bottom + margin;

  if (Math.max(p1.x, p2.x) <= bLeft || Math.min(p1.x, p2.x) >= bRight) return false;
  if (Math.max(p1.y, p2.y) <= bTop || Math.min(p1.y, p2.y) >= bBottom) return false;

  if (p1.x > bLeft && p1.x < bRight && p1.y > bTop && p1.y < bBottom) return true;
  if (p2.x > bLeft && p2.x < bRight && p2.y > bTop && p2.y < bBottom) return true;

  if (p1.x === p2.x) {
    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    return p1.x > bLeft && p1.x < bRight && maxY > bTop && minY < bBottom;
  }
  if (p1.y === p2.y) {
    const minX = Math.min(p1.x, p2.x);
    const maxX = Math.max(p1.x, p2.x);
    return p1.y > bTop && p1.y < bBottom && maxX > bLeft && minX < bRight;
  }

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

  return t0 < t1 && t1 > 0 && t0 < 1;
}

/**
 * 两个 AABB 矩形是否相交
 */
export function isBoxOverlapping(a: Rect, b: Rect, margin = 0): boolean {
  return (
    a.right + margin > b.left &&
    a.left - margin < b.right &&
    a.bottom + margin > b.top &&
    a.top - margin < b.bottom
  );
}

/**
 * 将折线数组格式化为圆角平滑 SVG Path
 */
export function formatSmoothOrthogonalPath(points: Point[], cornerRadius = 8): string {
  if (points.length < 2) return '';
  if (points.length === 2) {
    return `M ${points[0]!.x} ${points[0]!.y} L ${points[1]!.x} ${points[1]!.y}`;
  }

  let d = `M ${points[0]!.x} ${points[0]!.y}`;

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const next = points[i + 1]!;

    const dInX = curr.x - prev.x;
    const dInY = curr.y - prev.y;
    const lenIn = Math.hypot(dInX, dInY);

    const dOutX = next.x - curr.x;
    const dOutY = next.y - curr.y;
    const lenOut = Math.hypot(dOutX, dOutY);

    if (lenIn < 1 || lenOut < 1) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }

    const dirInX = dInX / lenIn;
    const dirInY = dInY / lenIn;
    const dirOutX = dOutX / lenOut;
    const dirOutY = dOutY / lenOut;

    // 若前后方向共线，直接画直线
    if (Math.abs(dirInX * dirOutX + dirInY * dirOutY) > 0.999) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }

    const r = Math.min(cornerRadius, lenIn / 2, lenOut / 2);
    const startX = curr.x - dirInX * r;
    const startY = curr.y - dirInY * r;
    const endX = curr.x + dirOutX * r;
    const endY = curr.y + dirOutY * r;

    d += ` L ${startX} ${startY} Q ${curr.x} ${curr.y} ${endX} ${endY}`;
  }

  const last = points[points.length - 1]!;
  d += ` L ${last.x} ${last.y}`;
  return d;
}

/**
 * 化简折线，消除共线连续中间点
 */
export function simplifyOrthogonalPoints(pts: Point[]): Point[] {
  if (pts.length <= 2) return pts;
  const result: Point[] = [pts[0]!];

  for (let i = 1; i < pts.length - 1; i++) {
    const prev = result[result.length - 1]!;
    const curr = pts[i]!;
    const next = pts[i + 1]!;

    const isCollinearX = prev.x === curr.x && curr.x === next.x;
    const isCollinearY = prev.y === curr.y && curr.y === next.y;

    if (!isCollinearX && !isCollinearY) {
      result.push(curr);
    }
  }

  result.push(pts[pts.length - 1]!);
  return result;
}

/**
 * 正交避障路由器
 * 寻找一条从起点卡片到终点卡片、避开所有中间障碍卡片、带转弯惩罚的最优正交路径
 */
export function routeOrthogonalEdge(
  fromBox: Rect,
  toBox: Rect,
  allObstacles: Rect[],
  parallelIndex: number,
  parallelTotal: number,
): Point[] {
  const cxA = (fromBox.left + fromBox.right) / 2;
  const cyA = (fromBox.top + fromBox.bottom) / 2;
  const cxB = (toBox.left + toBox.right) / 2;
  const cyB = (toBox.top + toBox.bottom) / 2;

  const dx = cxB - cxA;
  const dy = cyB - cyA;
  const isHorizontal = Math.abs(dx) >= Math.abs(dy) * 0.7;

  // 端口分轨计算（规整错开，避免多条重合）
  const normIdx = parallelIndex - (parallelTotal - 1) / 2;
  const portSpacing = parallelTotal > 1 ? Math.min(20, 50 / (parallelTotal - 1)) : 0;
  const portOffset = normIdx * portSpacing;

  let startPort: Point;
  let endPort: Point;
  let startStub: Point;
  let endStub: Point;

  const STUB = 18;

  if (isHorizontal) {
    if (dx >= 0) {
      // 从左到右
      startPort = { x: fromBox.right, y: cyA + portOffset };
      endPort = { x: toBox.left, y: cyB + portOffset };
      startStub = { x: startPort.x + STUB, y: startPort.y };
      endStub = { x: endPort.x - STUB, y: endPort.y };
    } else {
      // 从右到左
      startPort = { x: fromBox.left, y: cyA + portOffset };
      endPort = { x: toBox.right, y: cyB + portOffset };
      startStub = { x: startPort.x - STUB, y: startPort.y };
      endStub = { x: endPort.x + STUB, y: endPort.y };
    }
  } else {
    if (dy >= 0) {
      // 从上到下
      startPort = { x: cxA + portOffset, y: fromBox.bottom };
      endPort = { x: cxB + portOffset, y: toBox.top };
      startStub = { x: startPort.x, y: startPort.y + STUB };
      endStub = { x: endPort.x, y: endPort.y - STUB };
    } else {
      // 从下到上
      startPort = { x: cxA + portOffset, y: fromBox.top };
      endPort = { x: cxB + portOffset, y: toBox.bottom };
      startStub = { x: startPort.x, y: startPort.y - STUB };
      endStub = { x: endPort.x, y: endPort.y - STUB };
    }
  }

  // 筛选需要避开的第三方障碍卡片
  const otherObstacles = allObstacles.filter((box) => {
    const isFrom = Math.abs(box.left - fromBox.left) < 1 && Math.abs(box.top - fromBox.top) < 1;
    const isTo = Math.abs(box.left - toBox.left) < 1 && Math.abs(box.top - toBox.top) < 1;
    return !isFrom && !isTo;
  });

  // 1. 尝试直接 2-bend 正交路径（当两卡片间直线通道畅通无障碍时）
  const midOffset = parallelTotal > 1 ? normIdx * 14 : 0;
  if (isHorizontal) {
    const naturalMidX = (startStub.x + endStub.x) / 2 + midOffset;
    const directCandidate: Point[] = [
      startPort,
      startStub,
      { x: naturalMidX, y: startStub.y },
      { x: naturalMidX, y: endStub.y },
      endStub,
      endPort,
    ];

    let hasObstacleCollision = false;
    for (let i = 0; i < directCandidate.length - 1; i++) {
      for (const obs of otherObstacles) {
        if (isSegmentIntersectingBox(directCandidate[i]!, directCandidate[i + 1]!, obs, CARD_MARGIN)) {
          hasObstacleCollision = true;
          break;
        }
      }
      if (hasObstacleCollision) break;
    }

    if (!hasObstacleCollision) {
      return simplifyOrthogonalPoints(directCandidate);
    }
  } else {
    const naturalMidY = (startStub.y + endStub.y) / 2 + midOffset;
    const directCandidate: Point[] = [
      startPort,
      startStub,
      { x: startStub.x, y: naturalMidY },
      { x: endStub.x, y: naturalMidY },
      endStub,
      endPort,
    ];

    let hasObstacleCollision = false;
    for (let i = 0; i < directCandidate.length - 1; i++) {
      for (const obs of otherObstacles) {
        if (isSegmentIntersectingBox(directCandidate[i]!, directCandidate[i + 1]!, obs, CARD_MARGIN)) {
          hasObstacleCollision = true;
          break;
        }
      }
      if (hasObstacleCollision) break;
    }

    if (!hasObstacleCollision) {
      return simplifyOrthogonalPoints(directCandidate);
    }
  }

  // 2. 当直接路径被第三方障碍遮挡时，执行确定性正交通道图 A* 寻路
  // 收集坐标压缩候选线
  const margin = CARD_MARGIN;
  const xSet = new Set<number>([
    startPort.x,
    startStub.x,
    endStub.x,
    endPort.x,
  ]);
  const ySet = new Set<number>([
    startPort.y,
    startStub.y,
    endStub.y,
    endPort.y,
  ]);

  for (const obs of otherObstacles) {
    xSet.add(obs.left - margin - 4);
    xSet.add(obs.right + margin + 4);
    ySet.add(obs.top - margin - 4);
    ySet.add(obs.bottom + margin + 4);
  }

  // 包含上下外绕通道（安全外侧通道）
  const allTops = otherObstacles.map((o) => o.top);
  const allBottoms = otherObstacles.map((o) => o.bottom);
  const minTop = allTops.length ? Math.min(...allTops, fromBox.top, toBox.top) : 0;
  const maxBottom = allBottoms.length ? Math.max(...allBottoms, fromBox.bottom, toBox.bottom) : 600;

  // 外绕走廊高度（按并线索引微调防止多条外绕线重叠）
  const topCorridorY = minTop - margin - 20 - Math.abs(normIdx) * 12;
  const bottomCorridorY = maxBottom + margin + 20 + Math.abs(normIdx) * 12;
  ySet.add(topCorridorY);
  ySet.add(bottomCorridorY);

  const xList = [...xSet].sort((a, b) => a - b);
  const yList = [...ySet].sort((a, b) => a - b);

  // 构造网格点并利用 A* 搜索最优避障折线
  interface NodeState {
    x: number;
    y: number;
    dir: 'H' | 'V' | 'START';
    cost: number;
    parent?: NodeState;
  }

  const startNode: NodeState = {
    x: startStub.x,
    y: startStub.y,
    dir: 'START',
    cost: 0,
  };

  const keyOf = (x: number, y: number, dir: string) => `${x},${y},${dir}`;
  const openList: NodeState[] = [startNode];
  const closedSet = new Set<string>();

  const isSegmentValid = (p1: Point, p2: Point) => {
    for (const obs of otherObstacles) {
      if (isSegmentIntersectingBox(p1, p2, obs, margin)) {
        return false;
      }
    }
    return true;
  };

  let bestEndNode: NodeState | null = null;
  let iterations = 0;
  const MAX_ITERATIONS = 1200;

  while (openList.length > 0 && iterations++ < MAX_ITERATIONS) {
    // 启发式优先排序
    openList.sort((a, b) => {
      const hA = Math.abs(a.x - endStub.x) + Math.abs(a.y - endStub.y);
      const hB = Math.abs(b.x - endStub.x) + Math.abs(b.y - endStub.y);
      return a.cost + hA - (b.cost + hB);
    });

    const current = openList.shift()!;
    const stateKey = keyOf(current.x, current.y, current.dir);
    if (closedSet.has(stateKey)) continue;
    closedSet.add(stateKey);

    if (Math.abs(current.x - endStub.x) < 2 && Math.abs(current.y - endStub.y) < 2) {
      bestEndNode = current;
      break;
    }

    // 邻居扩展：当前 X 的纵向邻居与当前 Y 的横向邻居
    // 1. 沿当前 Y 寻找相邻合法 X
    const curXIdx = xList.indexOf(current.x);
    const candidateXIndices = [curXIdx - 1, curXIdx + 1];
    for (const nXIdx of candidateXIndices) {
      if (nXIdx < 0 || nXIdx >= xList.length) continue;
      const nextX = xList[nXIdx]!;
      const p1 = { x: current.x, y: current.y };
      const p2 = { x: nextX, y: current.y };
      if (!isSegmentValid(p1, p2)) continue;

      const turnPenalty = current.dir === 'V' ? 60 : 0;
      const stepCost = Math.abs(nextX - current.x) + turnPenalty;
      const nextNode: NodeState = {
        x: nextX,
        y: current.y,
        dir: 'H',
        cost: current.cost + stepCost,
        parent: current,
      };
      if (!closedSet.has(keyOf(nextX, current.y, 'H'))) {
        openList.push(nextNode);
      }
    }

    // 2. 沿当前 X 寻找相邻合法 Y
    const curYIdx = yList.indexOf(current.y);
    const candidateYIndices = [curYIdx - 1, curYIdx + 1];
    for (const nYIdx of candidateYIndices) {
      if (nYIdx < 0 || nYIdx >= yList.length) continue;
      const nextY = yList[nYIdx]!;
      const p1 = { x: current.x, y: current.y };
      const p2 = { x: current.x, y: nextY };
      if (!isSegmentValid(p1, p2)) continue;

      const turnPenalty = current.dir === 'H' ? 60 : 0;
      const stepCost = Math.abs(nextY - current.y) + turnPenalty;
      const nextNode: NodeState = {
        x: current.x,
        y: nextY,
        dir: 'V',
        cost: current.cost + stepCost,
        parent: current,
      };
      if (!closedSet.has(keyOf(current.x, nextY, 'V'))) {
        openList.push(nextNode);
      }
    }
  }

  // 3. 构建结果点集
  const rawPoints: Point[] = [endPort];
  if (bestEndNode) {
    let curr: NodeState | undefined = bestEndNode;
    while (curr) {
      rawPoints.push({ x: curr.x, y: curr.y });
      curr = curr.parent;
    }
  } else {
    // 兜底外绕：若极端情况下 A* 未覆盖，强制走外侧通道
    const safeDetourY = cyA <= cyB ? topCorridorY : bottomCorridorY;
    rawPoints.push(
      endStub,
      { x: endStub.x, y: safeDetourY },
      { x: startStub.x, y: safeDetourY },
      startStub,
    );
  }
  rawPoints.push(startPort);
  rawPoints.reverse();

  return simplifyOrthogonalPoints(rawPoints);
}

/**
 * 沿所属路径寻找无冲突标签位置
 */
export function placeLabelAlongPath(
  points: Point[],
  displayLabel: string,
  allCards: Rect[],
  placedLabels: Rect[],
  parallelIndex: number,
  parallelTotal: number,
): { labelX: number; labelY: number; boxWidth: number; boxHeight: number } {
  const boxWidth = Math.max(38, displayLabel.length * 11 + 16);
  const boxHeight = LABEL_HEIGHT;

  // 寻找所有足够长的直线段
  const candidateSegments: { p1: Point; p2: Point; length: number; isHorizontal: boolean }[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const length = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    candidateSegments.push({
      p1,
      p2,
      length,
      isHorizontal: Math.abs(p1.y - p2.y) < 1,
    });
  }

  // 优先按长度降序排序
  candidateSegments.sort((a, b) => b.length - a.length);

  for (const seg of candidateSegments) {
    // 产生候选分段位置 t
    const tCandidates: number[] = [];
    if (parallelTotal === 1) {
      tCandidates.push(0.5, 0.4, 0.6, 0.3, 0.7);
    } else if (parallelTotal === 2) {
      if (parallelIndex === 0) {
        tCandidates.push(0.35, 0.25, 0.45);
      } else {
        tCandidates.push(0.65, 0.75, 0.55);
      }
    } else {
      const baseRatio = 0.2 + (parallelIndex / (parallelTotal - 1)) * 0.6;
      tCandidates.push(baseRatio, 0.5, 0.35, 0.65);
    }

    for (const t of tCandidates) {
      const candX = seg.p1.x + (seg.p2.x - seg.p1.x) * t;
      const candY = seg.p1.y + (seg.p2.y - seg.p1.y) * t;

      const candBox: Rect = {
        left: candX - boxWidth / 2,
        right: candX + boxWidth / 2,
        top: candY - boxHeight / 2,
        bottom: candY + boxHeight / 2,
      };

      // 检查是否与任何卡片重叠（安全边距 4px）
      let collidesWithCard = false;
      for (const card of allCards) {
        if (isBoxOverlapping(candBox, card, 4)) {
          collidesWithCard = true;
          break;
        }
      }
      if (collidesWithCard) continue;

      // 检查是否与已放置的标签重叠
      let collidesWithLabel = false;
      for (const placed of placedLabels) {
        if (isBoxOverlapping(candBox, placed, 4)) {
          collidesWithLabel = true;
          break;
        }
      }
      if (collidesWithLabel) continue;

      // 找到完全合法的无遮挡位置
      placedLabels.push(candBox);
      return { labelX: candX, labelY: candY, boxWidth, boxHeight };
    }
  }

  // 兜底：若所有常规候选均碰撞，选择最长段并在垂直/水平方向偏置避让
  const primarySeg = candidateSegments[0] ?? {
    p1: points[0] ?? { x: 0, y: 0 },
    p2: points[points.length - 1] ?? { x: 100, y: 100 },
    length: 100,
    isHorizontal: true,
  };

  const fallbackX = (primarySeg.p1.x + primarySeg.p2.x) / 2;
  const fallbackY = (primarySeg.p1.y + primarySeg.p2.y) / 2;

  // 偏移避让查找空位
  let finalX = fallbackX;
  let finalY = fallbackY;
  const offsets = [0, 16, -16, 32, -32, 48, -48];

  for (const dy of offsets) {
    const testBox: Rect = {
      left: finalX - boxWidth / 2,
      right: finalX + boxWidth / 2,
      top: finalY + dy - boxHeight / 2,
      bottom: finalY + dy + boxHeight / 2,
    };

    const cardConflict = allCards.some((c) => isBoxOverlapping(testBox, c, 2));
    const labelConflict = placedLabels.some((l) => isBoxOverlapping(testBox, l, 2));

    if (!cardConflict && !labelConflict) {
      finalY += dy;
      placedLabels.push(testBox);
      return { labelX: finalX, labelY: finalY, boxWidth, boxHeight };
    }
  }

  placedLabels.push({
    left: finalX - boxWidth / 2,
    right: finalX + boxWidth / 2,
    top: finalY - boxHeight / 2,
    bottom: finalY + boxHeight / 2,
  });

  return { labelX: finalX, labelY: finalY, boxWidth, boxHeight };
}

/**
 * 历史兼容接口：保留方法签名以保证现有业务逻辑无缝调用
 */
export function calculateChanneledAdaptiveEdge(
  fromPos: { x: number; y: number },
  toPos: { x: number; y: number },
  parallelIndex: number,
  parallelTotal: number,
  label: string,
  obstacles: Rect[] = [],
) {
  const fromBox: Rect = {
    left: fromPos.x,
    top: fromPos.y,
    right: fromPos.x + CARD_WIDTH,
    bottom: fromPos.y + CARD_HEIGHT,
  };
  const toBox: Rect = {
    left: toPos.x,
    top: toPos.y,
    right: toPos.x + CARD_WIDTH,
    bottom: toPos.y + CARD_HEIGHT,
  };

  const points = routeOrthogonalEdge(fromBox, toBox, obstacles, parallelIndex, parallelTotal);
  const d = formatSmoothOrthogonalPath(points);

  const placedLabels: Rect[] = [];
  const { labelX, labelY, boxWidth } = placeLabelAlongPath(
    points,
    label,
    [fromBox, toBox, ...obstacles],
    placedLabels,
    parallelIndex,
    parallelTotal,
  );

  return { d, points, labelX, labelY, boxWidth };
}

/**
 * 历史兼容接口：多标签碰撞后推移松弛
 */
export function resolveLabelCollisions<T extends RoutingNode>(
  edges: DynamicEdgeItem[],
  cardNodes: T[],
  getNodeCoords: (node: T) => { x: number; y: number },
) {
  const boxHeight = LABEL_HEIGHT;
  const cards: Rect[] = cardNodes.map((n) => {
    const pos = getNodeCoords(n);
    return {
      left: pos.x,
      top: pos.y,
      right: pos.x + CARD_WIDTH,
      bottom: pos.y + CARD_HEIGHT,
    };
  });

  // 1. 标签两两防重叠推移
  for (let it = 0; it < 6; it++) {
    for (let i = 0; i < edges.length; i++) {
      for (let j = i + 1; j < edges.length; j++) {
        const a = edges[i]!;
        const b = edges[j]!;

        const minW = (a.boxWidth + b.boxWidth) / 2 + 6;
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

  // 2. 防止标签侵入或贴在卡片边缘上
  for (const edge of edges) {
    for (const card of cards) {
      const cardLeft = card.left - 4;
      const cardRight = card.right + 4;
      const cardTop = card.top - 4;
      const cardBottom = card.bottom + 4;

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

  // 3. 终检重叠修复：若推移后标签仍有重叠，强制错开
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i]!;
      const b = edges[j]!;
      const boxA: Rect = {
        left: a.labelX - a.boxWidth / 2,
        right: a.labelX + a.boxWidth / 2,
        top: a.labelY - boxHeight / 2,
        bottom: a.labelY + boxHeight / 2,
      };
      const boxB: Rect = {
        left: b.labelX - b.boxWidth / 2,
        right: b.labelX + b.boxWidth / 2,
        top: b.labelY - boxHeight / 2,
        bottom: b.labelY + boxHeight / 2,
      };

      if (isBoxOverlapping(boxA, boxB, 2)) {
        b.labelY += boxHeight + 4;
      }
    }
  }
}

/**
 * 构建全局连线与自适应防遮挡标签集合
 */
export function buildDynamicEdges<T extends RoutingNode>(
  rawEdges: RelationEdge[],
  nodes: T[],
  getNodeCoords: (node: T) => { x: number; y: number },
): DynamicEdgeItem[] {
  const owners = new Map(nodes.flatMap((n) => n.children.map((child) => [child.key, n] as const)));

  const allCards: Rect[] = nodes.map((n) => {
    const pos = getNodeCoords(n);
    return {
      left: pos.x,
      top: pos.y,
      right: pos.x + CARD_WIDTH,
      bottom: pos.y + CARD_HEIGHT,
    };
  });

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
  const placedLabels: Rect[] = [];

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

      const fromBox: Rect = {
        left: fromPos.x,
        top: fromPos.y,
        right: fromPos.x + CARD_WIDTH,
        bottom: fromPos.y + CARD_HEIGHT,
      };
      const toBox: Rect = {
        left: toPos.x,
        top: toPos.y,
        right: toPos.x + CARD_WIDTH,
        bottom: toPos.y + CARD_HEIGHT,
      };

      const points = routeOrthogonalEdge(fromBox, toBox, allCards, idx, total);
      const d = formatSmoothOrthogonalPath(points);

      const { labelX, labelY, boxWidth, boxHeight } = placeLabelAlongPath(
        points,
        edge.displayLabel,
        allCards,
        placedLabels,
        idx,
        total,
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
        points,
        labelX,
        labelY,
        boxWidth,
        boxHeight,
      });
    });
  }

  // 全局标签二次松弛兜底
  resolveLabelCollisions(result, nodes, getNodeCoords);

  return result;
}
