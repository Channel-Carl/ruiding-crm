import {
  RELATION_ENTITY_LABELS,
  type RelationEdge,
  type RelationGraph,
  type RelationNode,
  type RelationEntityType,
} from '@ruiding/shared';
import {
  CARD_WIDTH,
  CARD_HEIGHT,
  buildDynamicEdges,
  type DynamicEdgeItem,
  type Point,
  type Rect,
  type RoutingNode,
} from './relation-routing';

export const LANE_STEP = 340;
export const V_GAP = 32;
export const V_STEP = CARD_HEIGHT + V_GAP;
export const PAD_X = 40;
export const PAD_Y = 60;
export const LANE_TITLE_HEIGHT = 36;

export const LANE_NAMES = [
  '客户与方向',
  '商务与商机',
  '合同与回款',
  '采购与库存',
  '交付与售后',
];

export const ENTITY_LANES: Partial<Record<RelationEntityType, number>> = {
  // 阶段 0：客户与方向
  organization_unit: 0,
  contact: 0,
  research_topic: 0,

  // 阶段 1：商务与商机
  opportunity: 1,
  activity: 1,
  task: 1,
  notification: 1,
  audit_log: 1,
  opportunity_stage_history: 1,

  // 阶段 2：合同与回款（由商机直接向右推进）
  contract: 2,
  contract_item: 2,
  payment_installment: 2,
  payment_receipt: 2,
  monthly_profit: 2,

  // 阶段 3：采购与库存（合同明细向右调拨/出库，供应商与采购向右入库）
  supplier: 3,
  purchase_order: 3,
  purchase_order_item: 3,
  goods_receipt: 3,
  product: 3,
  inventory_item: 3,
  inventory_batch: 3,
  inventory_movement: 3,
  inventory_adjustment: 3,
  inventory_opening_balance: 3,
  inventory_item_serial_history: 3,

  // 阶段 4：交付与售后（库存出库向右交付并形成客户资产及售后保障）
  delivery_order: 4,
  delivery_item: 4,
  delivery_receipt: 4,
  asset: 4,
  service_case: 4,
  service_action: 4,
  service_part: 4,
  asset_history: 4,
  delivery_reversal: 4,
};

/**
 * 业务主干核心交易实体白名单
 * 主干模式下仅展示这些核心单据，剥离边缘流水/历史日志/微观子明细等次要杂讯
 */
export const BACKBONE_ENTITY_TYPES = new Set<RelationEntityType>([
  'organization_unit',
  'contact',
  'opportunity',
  'contract',
  'contract_item',
  'payment_installment',
  'payment_receipt',
  'monthly_profit',
  'product',
  'supplier',
  'purchase_order',
  'goods_receipt',
  'inventory_batch',
  'inventory_item',
  'delivery_order',
  'delivery_receipt',
  'asset',
  'service_case',
]);

export interface DisplayNode extends RoutingNode {
  key: string;
  label: string;
  type: RelationEntityType;
  node?: RelationNode;
  children: RelationNode[];
  initialX: number;
  initialY: number;
  lane: number;
  laneIndex: number;
}

export interface DisplayLane {
  index: number;
  name: string;
  count: number;
  x: number;
}

export interface GraphBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface LayoutResult {
  nodes: DisplayNode[];
  lanes: DisplayLane[];
  edges: DynamicEdgeItem[];
  bounds: GraphBounds;
  getNodeCoords: (node: DisplayNode) => Point;
}

export interface ComputeLayoutOptions {
  graph: RelationGraph | null;
  unfolded?: Set<string>;
  typeFilter?: RelationEntityType[];
  customPositions?: Map<string, Point>;
  viewMode?: 'backbone' | 'full';
}

/**
 * 主干模式展示折叠：把“合同 → 合同明细 → 产品”收拢为合同到产品的聚合边。
 * 明细上的设备、交付、库存等其他关联改为挂到所属合同，既减少中间卡，又保留全部真实关系。
 */
export function collapsePassThroughContractItems(
  graph: RelationGraph | null,
  enabled = true,
): RelationGraph | null {
  if (!graph || !enabled) return graph;

  const nodesByKey = new Map(graph.nodes.map((node) => [node.key, node]));
  const edgesByNodeKey = new Map<string, RelationEdge[]>();
  for (const edge of graph.edges) {
    for (const key of [edge.source, edge.target]) {
      if (!edgesByNodeKey.has(key)) edgesByNodeKey.set(key, []);
      edgesByNodeKey.get(key)!.push(edge);
    }
  }

  const collapsedItems = graph.nodes.filter((node) => {
    if (node.type !== 'contract_item' || node.key === graph.root) return false;
    if (graph.more.some((item) => item.key === node.key)) return false;

    const incidentEdges = edgesByNodeKey.get(node.key) ?? [];
    const neighbors = incidentEdges.map((edge) =>
      nodesByKey.get(edge.source === node.key ? edge.target : edge.source),
    );
    return (
      new Set(neighbors.filter((neighbor) => neighbor?.type === 'contract')).size === 1 &&
      new Set(neighbors.filter((neighbor) => neighbor?.type === 'product')).size === 1
    );
  });
  if (!collapsedItems.length) return graph;

  const collapsedKeys = new Set(collapsedItems.map((node) => node.key));
  const derivedEdges: RelationEdge[] = [];
  for (const item of collapsedItems) {
    const incidentEdges = edgesByNodeKey.get(item.key) ?? [];
    const neighbors = incidentEdges.map((edge) =>
      nodesByKey.get(edge.source === item.key ? edge.target : edge.source),
    );
    const contract = neighbors.find((node) => node?.type === 'contract');
    const product = neighbors.find((node) => node?.type === 'product');

    derivedEdges.push({
      key: `derived:contract_item:${item.id}:${contract!.key}->${product!.key}`,
      source: contract!.key,
      target: product!.key,
      label: '合同产品',
      history: item.history || incidentEdges.every((edge) => edge.history),
      evidence: 'contract_item.product_id',
    });

    for (const edge of incidentEdges) {
      const neighbor =
        edge.source === item.key ? nodesByKey.get(edge.target) : nodesByKey.get(edge.source);
      if (neighbor?.type === 'contract' || neighbor?.type === 'product') continue;

      const itemIsSource = edge.source === item.key;
      derivedEdges.push({
        ...edge,
        key: `derived:contract_item_link:${item.id}:${edge.key}`,
        source: itemIsSource ? contract!.key : edge.source,
        target: itemIsSource ? edge.target : contract!.key,
        history: edge.history || item.history,
      });
    }
  }

  return {
    ...graph,
    nodes: graph.nodes.filter((node) => !collapsedKeys.has(node.key)),
    edges: graph.edges.filter(
      (edge) => !collapsedKeys.has(edge.source) && !collapsedKeys.has(edge.target),
    ).concat(derivedEdges),
  };
}

/**
 * 计算全景图的展示节点、泳道以及自适应初始坐标
 */
export function computeBaseDisplayNodes(
  graph: RelationGraph | null,
  unfolded: Set<string> = new Set(),
  typeFilter: RelationEntityType[] = [],
  viewMode: 'backbone' | 'full' = 'full',
): { nodes: DisplayNode[]; lanes: DisplayLane[] } {
  if (!graph || !graph.nodes.length) {
    return { nodes: [], lanes: [] };
  }

  // 1. 按实体类型归类（主干模式下过滤边缘微观辅助节点，但始终保留根中心节点）
  const buckets = new Map<RelationEntityType, RelationNode[]>();
  for (const node of graph.nodes) {
    if (viewMode === 'backbone' && !BACKBONE_ENTITY_TYPES.has(node.type) && node.key !== graph.root) {
      continue;
    }
    if (typeFilter.length && !typeFilter.includes(node.type) && node.key !== graph.root) {
      continue;
    }
    if (!buckets.has(node.type)) buckets.set(node.type, []);
    buckets.get(node.type)!.push(node);
  }

  const activeLanes = [...new Set([...buckets.keys()].map((type) => ENTITY_LANES[type] ?? 1))].sort(
    (a, b) => a - b,
  );

  const rootKey = graph.root;
  const directConnectedKeys = new Set(
    (graph.edges ?? [])
      .filter((e) => e.source === rootKey || e.target === rootKey)
      .flatMap((e) => [e.source, e.target]),
  );

  const laneCardGroups = new Map<
    number,
    { node?: RelationNode; children: RelationNode[]; type: RelationEntityType }[]
  >();
  for (const lane of activeLanes) {
    laneCardGroups.set(lane, []);
  }

  // 2. 多条同类明细默认折叠：当同类非中心节点数量 >= 2 时，默认聚合为折叠卡片；展开后才平铺展示
  for (const [type, values] of buckets) {
    const center = values.filter((n) => n.key === rootKey);
    const rest = values.filter((n) => n.key !== rootKey);

    const groups: { node?: RelationNode; children: RelationNode[]; type: RelationEntityType }[] =
      center.map((node) => ({
        node,
        children: [node],
        type,
      }));

    if (rest.length > 1 && !unfolded.has(type)) {
      groups.push({ children: rest, type });
    } else {
      groups.push(...rest.map((node) => ({ node, children: [node], type })));
    }

    const lane = ENTITY_LANES[type] ?? 1;
    laneCardGroups.get(lane)?.push(...groups);
  }

  // 3. 泳道内启发式重心排序（中心优先，直连次之，聚合卡片置底）
  for (const [, items] of laneCardGroups) {
    items.sort((a, b) => {
      const isRootA = a.node?.key === rootKey;
      const isRootB = b.node?.key === rootKey;
      if (isRootA) return -1;
      if (isRootB) return 1;

      const isConnA = a.children.some((c) => directConnectedKeys.has(c.key));
      const isConnB = b.children.some((c) => directConnectedKeys.has(c.key));
      if (isConnA && !isConnB) return -1;
      if (!isConnA && isConnB) return 1;

      const isGroupA = !a.node;
      const isGroupB = !b.node;
      if (isGroupA !== isGroupB) return isGroupA ? 1 : -1;

      // 稳定 key 排序保障确定性
      const keyA = a.node?.key ?? `group:${a.type}`;
      const keyB = b.node?.key ?? `group:${b.type}`;
      return keyA.localeCompare(keyB);
    });
  }

  // 4. 分配列位置与初始纵坐标
  const result: DisplayNode[] = [];
  const laneMeta: DisplayLane[] = [];

  activeLanes.forEach((lane, laneIndex) => {
    const items = laneCardGroups.get(lane) ?? [];
    const laneX = PAD_X + laneIndex * LANE_STEP;
    laneMeta.push({
      index: lane,
      name: LANE_NAMES[lane] ?? '业务',
      count: items.reduce((sum, item) => sum + item.children.length, 0),
      x: laneX,
    });

    items.forEach((item, itemIndex) => {
      result.push({
        ...item,
        key: item.node?.key ?? `group:${item.type}`,
        label:
          item.node?.label ??
          `${RELATION_ENTITY_LABELS[item.type]} · 已加载 ${item.children.length} 条`,
        lane,
        laneIndex,
        initialX: laneX,
        initialY: PAD_Y + itemIndex * V_STEP,
      });
    });
  });

  return { nodes: result, lanes: laneMeta };
}

/**
 * 计算包含全部卡片、连线走线点与标签的统一真实包围盒
 */
export function computeGraphBounds(
  nodes: DisplayNode[],
  lanes: DisplayLane[],
  edges: DynamicEdgeItem[],
  getNodeCoords: (node: DisplayNode) => Point,
): GraphBounds {
  if (!nodes.length) {
    return { minX: 0, minY: 0, maxX: 800, maxY: 600, width: 800, height: 600 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  // 1. 泳道标题区
  for (const lane of lanes) {
    minX = Math.min(minX, lane.x);
    maxX = Math.max(maxX, lane.x + CARD_WIDTH);
    minY = Math.min(minY, PAD_Y - LANE_TITLE_HEIGHT);
  }

  // 2. 节点卡片范围
  for (const node of nodes) {
    const pos = getNodeCoords(node);
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + CARD_WIDTH);
    maxY = Math.max(maxY, pos.y + CARD_HEIGHT);
  }

  // 3. 连线全部折点范围（覆盖外绕走线）
  for (const edge of edges) {
    for (const pt of edge.points ?? []) {
      minX = Math.min(minX, pt.x);
      minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x);
      maxY = Math.max(maxY, pt.y);
    }

    // 4. 标签胶囊范围
    const halfW = edge.boxWidth / 2;
    const halfH = (edge.boxHeight || 18) / 2;
    minX = Math.min(minX, edge.labelX - halfW);
    maxX = Math.max(maxX, edge.labelX + halfW);
    minY = Math.min(minY, edge.labelY - halfH);
    maxY = Math.max(maxY, edge.labelY + halfH);
  }

  const padding = 50;
  minX -= padding;
  minY -= padding;
  maxX += padding;
  maxY += padding;

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(800, maxX - minX),
    height: Math.max(600, maxY - minY),
  };
}

/**
 * 拖动释放时，若卡片与既有卡片重叠，自动调整至最近合法非重叠位置
 */
export function resolveCardDropOverlap(
  draggedKey: string,
  proposedPos: Point,
  allNodes: DisplayNode[],
  getNodeCoords: (node: DisplayNode) => Point,
): Point {
  const isOverlap = (p: Point, other: Point) => {
    return (
      Math.abs(p.x - other.x) < CARD_WIDTH - 20 &&
      Math.abs(p.y - other.y) < CARD_HEIGHT - 10
    );
  };

  const otherCoords = allNodes
    .filter((n) => n.key !== draggedKey)
    .map((n) => getNodeCoords(n));

  let finalPos = { ...proposedPos };
  let hasCollision = otherCoords.some((coord) => isOverlap(finalPos, coord));

  if (!hasCollision) return finalPos;

  // 向下或向上搜索最近空位
  const searchOffsets = [
    V_STEP,
    -V_STEP,
    V_STEP * 2,
    -V_STEP * 2,
    V_STEP * 3,
    -V_STEP * 3,
  ];

  for (const dy of searchOffsets) {
    const candidate = { x: proposedPos.x, y: Math.max(PAD_Y, proposedPos.y + dy) };
    if (!otherCoords.some((coord) => isOverlap(candidate, coord))) {
      return candidate;
    }
  }

  return finalPos;
}

/**
 * 统一几何计算顶层函数
 * 供 Vue 组件、单元测试与 E2E 纯函数复用
 */
export function calculateRelationLayout(options: ComputeLayoutOptions): LayoutResult {
  const {
    graph,
    unfolded = new Set(),
    typeFilter = [],
    customPositions = new Map(),
    viewMode = 'full',
  } = options;

  // 合同明细默认作为展示中转层折叠；用户明确筛选合同明细或将其设为中心时保留原始节点。
  const displayGraph = collapsePassThroughContractItems(
    graph,
    !typeFilter.includes('contract_item'),
  );
  const { nodes, lanes } = computeBaseDisplayNodes(
    displayGraph,
    unfolded,
    typeFilter,
    viewMode,
  );

  const getNodeCoords = (node: DisplayNode): Point => {
    const custom = customPositions.get(node.key);
    if (custom) return custom;
    return { x: node.initialX, y: node.initialY };
  };

  const edges = buildDynamicEdges(displayGraph?.edges ?? [], nodes, getNodeCoords);
  const bounds = computeGraphBounds(nodes, lanes, edges, getNodeCoords);

  return {
    nodes,
    lanes,
    edges,
    bounds,
    getNodeCoords,
  };
}
