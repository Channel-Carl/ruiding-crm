<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  RELATION_ENTITY_LABELS,
  relationQuerySchema,
  CONTRACT_STATUS_LABELS,
  OPPORTUNITY_STATUS_LABELS,
  SERVICE_STATUS_LABELS,
  TASK_STATUS_LABELS,
  INVENTORY_CUSTODY_STATUS_LABELS,
  PURCHASE_ORDER_STATUS_LABELS,
  GOODS_RECEIPT_STATUS_LABELS,
  DELIVERY_ORDER_STATUS_LABELS,
  OPENING_BALANCE_STATUS_LABELS,
  ASSET_LIFECYCLE_LABELS,
  type RelationGraph,
  type RelationNode,
  type RelationEntityType,
} from '@ruiding/shared';
import { getRelations } from '../api/relations';
import { formatApiError } from '../lib/api-error';
import { useAuthStore } from '../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const open = computed(() => route.hash.startsWith('#relations/'));
const query = computed(() => {
  const match = /^#relations\/([^/]+)\/([^/]+)$/.exec(route.hash);
  return match ? relationQuerySchema.safeParse({ type: match[1], id: match[2] }) : null;
});

const graph = ref<RelationGraph | null>(null);
const history = ref(false);
const listMode = ref(false);
const loading = ref(false);
const error = ref('');
const selectedKey = ref('');
const zoom = ref(0.85);
const panX = ref(40);
const panY = ref(30);
const viewportRef = ref<HTMLElement | null>(null);
const centers = ref<string[]>([]);
const unfolded = ref(new Set<string>());
const typeFilter = ref<RelationEntityType[]>([]);
const searchQuery = ref('');
const isSidePanelOpen = ref(true);
const activeDetailTab = ref<'base' | 'relations' | 'data' | 'audit'>('base');
const hoveredEdgeKey = ref('');

// 用户自由拖拽卡片后的自定义坐标
const customNodePositions = ref<Map<string, { x: number; y: number }>>(new Map());

let requestNumber = 0;
let controller: AbortController | undefined;

const nodesByKey = computed(() => new Map(graph.value?.nodes.map((n) => [n.key, n]) ?? []));
const selected = computed(() => nodesByKey.value.get(selectedKey.value));
const root = computed(() => nodesByKey.value.get(graph.value?.root ?? ''));
const more = computed(() => new Map(graph.value?.more.map((n) => [n.key, n.page]) ?? []));
const types = computed(() => [...new Set(graph.value?.nodes.map((n) => n.type) ?? [])]);

const selectedEdges = computed(
  () =>
    graph.value?.edges.filter(
      (e) => e.source === selectedKey.value || e.target === selectedKey.value,
    ) ?? [],
);

function evidenceLabel(value: string) {
  const names: Record<string, string> = {
    contact_affiliation: '任职记录',
    organization_topic: '机构方向标签',
    contact_topic: '人员方向标签',
    opportunity_stakeholder: '商机参与角色',
    opportunity_product: '商机产品',
    contract_opportunity: '合同关联商机',
    contract_party: '合同参与方',
    product_supplier: '产品供货关系',
    goods_receipt_item: '收货明细',
    supply_allocation: '库存占用记录',
    delivery_receipt_item: '签收明细',
    asset_inventory_item_link: '设备实物绑定记录',
    service_case_asset: '工单关联设备',
    service_case_contact: '工单联系人',
    service_part: '售后消耗配件',
    delivery_item: '交付出运明细',
    inventory_movement: '库存出入库流水',
    payment_installment: '分期到款',
  };
  return (
    names[value] ??
    RELATION_ENTITY_LABELS[value.split('.')[0] as RelationEntityType] ??
    '业务关联记录'
  );
}

const statusMaps: Partial<Record<RelationEntityType, Record<string, string>>> = {
  contract: CONTRACT_STATUS_LABELS,
  opportunity: OPPORTUNITY_STATUS_LABELS,
  service_case: SERVICE_STATUS_LABELS,
  task: TASK_STATUS_LABELS,
  inventory_item: INVENTORY_CUSTODY_STATUS_LABELS,
  inventory_batch: INVENTORY_CUSTODY_STATUS_LABELS,
  purchase_order: PURCHASE_ORDER_STATUS_LABELS,
  goods_receipt: GOODS_RECEIPT_STATUS_LABELS,
  delivery_order: DELIVERY_ORDER_STATUS_LABELS,
  inventory_opening_balance: OPENING_BALANCE_STATUS_LABELS,
  asset: ASSET_LIFECYCLE_LABELS,
};

function status(node: RelationNode) {
  const label = statusMaps[node.type]?.[node.status];
  return node.history
    ? `${label ? `${label} · ` : ''}历史记录`
    : (label ?? RELATION_ENTITY_LABELS[node.type]);
}

// 方案一：6大业务阶段泳道（按商业交易推进顺序）
const laneNames = [
  '客户与方向',
  '商机与需求',
  '合同与回款',
  '采购与收货',
  '库存与出库',
  '交付与售后',
];

const lanes: Record<RelationEntityType, number> = {
  organization_unit: 0,
  contact: 0,
  research_topic: 0,

  opportunity: 1,
  activity: 1,
  task: 1,
  notification: 1,
  audit_log: 1,
  opportunity_stage_history: 1,

  contract: 2,
  contract_item: 2,
  payment_installment: 2,
  payment_receipt: 2,
  monthly_profit: 2,

  supplier: 3,
  purchase_order: 3,
  purchase_order_item: 3,
  goods_receipt: 3,

  product: 4,
  inventory_item: 4,
  inventory_batch: 4,
  inventory_movement: 4,
  inventory_adjustment: 4,
  inventory_opening_balance: 4,
  inventory_item_serial_history: 4,

  delivery_order: 5,
  delivery_item: 5,
  delivery_receipt: 5,
  delivery_reversal: 5,
  asset: 5,
  service_case: 5,
  service_action: 5,
  service_part: 5,
  asset_history: 5,
};

const entityColors: Partial<Record<RelationEntityType, { bg: string; text: string; initial: string }>> = {
  organization_unit: { bg: '#e0e7ff', text: '#3730a3', initial: '机' },
  contact:           { bg: '#e0e7ff', text: '#3730a3', initial: '人' },
  research_topic:    { bg: '#e0e7ff', text: '#3730a3', initial: '向' },
  opportunity:       { bg: '#fef3c7', text: '#92400e', initial: '商' },
  activity:          { bg: '#fef3c7', text: '#92400e', initial: '迹' },
  task:              { bg: '#fef3c7', text: '#92400e', initial: '待' },
  notification:      { bg: '#fef3c7', text: '#92400e', initial: '知' },
  audit_log:         { bg: '#f1f5f9', text: '#475569', initial: '审' },
  opportunity_stage_history: { bg: '#fef3c7', text: '#92400e', initial: '阶' },
  contract:          { bg: '#dbeafe', text: '#1e40af', initial: '合' },
  contract_item:     { bg: '#dbeafe', text: '#1e40af', initial: '明' },
  payment_installment:{ bg: '#d1fae5', text: '#065f46', initial: '期' },
  payment_receipt:   { bg: '#d1fae5', text: '#065f46', initial: '款' },
  monthly_profit:    { bg: '#ecfdf5', text: '#047857', initial: '润' },
  supplier:          { bg: '#f3e8ff', text: '#6b21a8', initial: '供' },
  purchase_order:    { bg: '#f3e8ff', text: '#6b21a8', initial: '采' },
  purchase_order_item:{ bg: '#f3e8ff', text: '#6b21a8', initial: '明' },
  goods_receipt:     { bg: '#f3e8ff', text: '#6b21a8', initial: '收' },
  product:           { bg: '#ccfbf1', text: '#115e59', initial: '品' },
  inventory_item:    { bg: '#ccfbf1', text: '#115e59', initial: '物' },
  inventory_batch:   { bg: '#ccfbf1', text: '#115e59', initial: '批' },
  inventory_movement:{ bg: '#ccfbf1', text: '#115e59', initial: '流' },
  inventory_adjustment:{ bg: '#ccfbf1', text: '#115e59', initial: '调' },
  inventory_opening_balance:{ bg: '#ccfbf1', text: '#115e59', initial: '初' },
  inventory_item_serial_history:{ bg: '#ccfbf1', text: '#115e59', initial: '序' },
  delivery_order:    { bg: '#ffe4e6', text: '#9f1239', initial: '发' },
  delivery_item:     { bg: '#ffe4e6', text: '#9f1239', initial: '行' },
  delivery_receipt:  { bg: '#ffe4e6', text: '#9f1239', initial: '签' },
  delivery_reversal: { bg: '#ffe4e6', text: '#9f1239', initial: '冲' },
  asset:             { bg: '#ccfbf1', text: '#115e59', initial: '设' },
  service_case:      { bg: '#dbeafe', text: '#1e40af', initial: '单' },
  service_action:    { bg: '#dbeafe', text: '#1e40af', initial: '处' },
  service_part:      { bg: '#f1f5f9', text: '#334155', initial: '配' },
  asset_history:     { bg: '#ccfbf1', text: '#115e59', initial: '史' },
};

function getEntityConfig(type: RelationEntityType) {
  return entityColors[type] ?? { bg: '#f1f5f9', text: '#475569', initial: '实' };
}

const CARD_WIDTH = 208;
const CARD_HEIGHT = 74;
const LANE_STEP = 330;
const V_GAP = 26;
const V_STEP = CARD_HEIGHT + V_GAP;
const PAD_X = 36;
const PAD_Y = 56;

export interface DisplayNode {
  key: string;
  label: string;
  type: RelationEntityType;
  node?: RelationNode;
  children: RelationNode[];
  x: number;
  y: number;
  lane: number;
  laneIndex: number;
}

export interface DisplayEdge {
  key: string;
  source: string;
  target: string;
  label: string;
  evidence: string;
  history?: boolean;
  fromKey: string;
  toKey: string;
  d: string;
  labelX: number;
  labelY: number;
}

export interface DisplayLane {
  index: number;
  name: string;
  count: number;
  x: number;
}

// 1. 基础拓扑布局计算（初始网格排布）
const baseTopology = computed(() => {
  const buckets = new Map<RelationEntityType, RelationNode[]>();
  for (const node of graph.value?.nodes ?? []) {
    if (
      typeFilter.value.length &&
      !typeFilter.value.includes(node.type) &&
      node.key !== graph.value?.root
    )
      continue;
    if (!buckets.has(node.type)) buckets.set(node.type, []);
    buckets.get(node.type)!.push(node);
  }

  const activeLanes = [...new Set([...buckets.keys()].map((type) => lanes[type] ?? 1))].sort(
    (a, b) => a - b,
  );

  const rootKey = graph.value?.root;
  const directConnectedKeys = new Set(
    (graph.value?.edges ?? [])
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

  for (const [type, values] of buckets) {
    const center = values.filter((n) => n.key === rootKey);
    const rest = values.filter((n) => n.key !== rootKey);
    const groups: { node?: RelationNode; children: RelationNode[]; type: RelationEntityType }[] =
      center.map((node) => ({
        node,
        children: [node],
        type,
      }));
    if (rest.length > 4 && !unfolded.value.has(type)) {
      groups.push({ children: rest, type });
    } else {
      groups.push(...rest.map((node) => ({ node, children: [node], type })));
    }
    const lane = lanes[type] ?? 1;
    laneCardGroups.get(lane)?.push(...groups);
  }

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

      return 0;
    });
  }

  const result: DisplayNode[] = [];
  const laneMeta: DisplayLane[] = [];
  const positions: number[] = [];

  activeLanes.forEach((lane, laneIndex) => {
    const items = laneCardGroups.get(lane) ?? [];
    positions.push(items.length);
    const laneX = PAD_X + laneIndex * LANE_STEP;
    laneMeta.push({
      index: lane,
      name: laneNames[lane] ?? '业务',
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
        x: laneX,
        y: PAD_Y + itemIndex * V_STEP,
      });
    });
  });

  const maxPositions = positions.length ? Math.max(...positions) : 0;
  return {
    nodes: result,
    lanes: laneMeta,
    width: Math.max(860, activeLanes.length * LANE_STEP + PAD_X * 2),
    height: Math.max(700, (maxPositions + 1) * V_STEP + PAD_Y * 2),
  };
});

// 2. 融合用户自定义拖拽位置的最终活跃节点
const activeNodes = computed<DisplayNode[]>(() => {
  return baseTopology.value.nodes.map((n) => {
    const custom = customNodePositions.value.get(n.key);
    return custom ? { ...n, x: custom.x, y: custom.y } : n;
  });
});

const activeNodesMap = computed(() => new Map(activeNodes.value.map((n) => [n.key, n])));

// 3. 智能自适应正交折线计算算法（动态根据实时节点坐标重绘）
function calculateAdaptiveEdge(
  fromNode: { x: number; y: number },
  toNode: { x: number; y: number },
  fromIndex = 0,
  fromTotal = 1,
  toIndex = 0,
  toTotal = 1,
) {
  const cxA = fromNode.x + CARD_WIDTH / 2;
  const cyA = fromNode.y + CARD_HEIGHT / 2;
  const cxB = toNode.x + CARD_WIDTH / 2;
  const cyB = toNode.y + CARD_HEIGHT / 2;

  const dx = cxB - cxA;
  const dy = cyB - cyA;

  let x1: number, y1: number, x2: number, y2: number, d: string, labelX: number, labelY: number;

  if (Math.abs(dx) > Math.abs(dy) * 0.75) {
    if (dx >= 0) {
      x1 = fromNode.x + CARD_WIDTH;
      y1 = fromNode.y + (CARD_HEIGHT * (fromIndex + 1)) / (fromTotal + 1);
      x2 = toNode.x;
      y2 = toNode.y + (CARD_HEIGHT * (toIndex + 1)) / (toTotal + 1);
    } else {
      x1 = fromNode.x;
      y1 = fromNode.y + (CARD_HEIGHT * (fromIndex + 1)) / (fromTotal + 1);
      x2 = toNode.x + CARD_WIDTH;
      y2 = toNode.y + (CARD_HEIGHT * (toIndex + 1)) / (toTotal + 1);
    }

    const midX = (x1 + x2) / 2;
    const r = Math.min(8, Math.abs(dx) / 4);

    if (Math.abs(y2 - y1) <= 6) {
      d = `M ${x1} ${y1} L ${x2} ${y2}`;
      labelX = midX;
      labelY = y1 - 9;
    } else {
      const s = y2 > y1 ? 1 : -1;
      d = `M ${x1} ${y1} L ${midX - (dx >= 0 ? r : -r)} ${y1} Q ${midX} ${y1} ${midX} ${y1 + s * r} L ${midX} ${y2 - s * r} Q ${midX} ${y2} ${midX + (dx >= 0 ? r : -r)} ${y2} L ${x2} ${y2}`;
      labelX = midX;
      labelY = (y1 + y2) / 2 - 9;
    }
  } else {
    if (dy >= 0) {
      x1 = fromNode.x + (CARD_WIDTH * (fromIndex + 1)) / (fromTotal + 1);
      y1 = fromNode.y + CARD_HEIGHT;
      x2 = toNode.x + (CARD_WIDTH * (toIndex + 1)) / (toTotal + 1);
      y2 = toNode.y;
    } else {
      x1 = fromNode.x + (CARD_WIDTH * (fromIndex + 1)) / (fromTotal + 1);
      y1 = fromNode.y;
      x2 = toNode.x + (CARD_WIDTH * (toIndex + 1)) / (toTotal + 1);
      y2 = toNode.y + CARD_HEIGHT;
    }

    const midY = (y1 + y2) / 2;
    const r = Math.min(8, Math.abs(dy) / 4);

    if (Math.abs(x2 - x1) <= 6) {
      d = `M ${x1} ${y1} L ${x2} ${y2}`;
      labelX = x1 + 12;
      labelY = midY;
    } else {
      const s = x2 > x1 ? 1 : -1;
      d = `M ${x1} ${y1} L ${x1} ${midY - (dy >= 0 ? r : -r)} Q ${x1} ${midY} ${x1 + s * r} ${midY} L ${x2 - s * r} ${midY} Q ${x2} ${midY} ${x2} ${midY + (dy >= 0 ? r : -r)} L ${x2} ${y2}`;
      labelX = (x1 + x2) / 2;
      labelY = midY - 9;
    }
  }

  return { d, labelX, labelY };
}

// 4. 实时动态连线与防遮挡白底标签计算
const activeEdges = computed<DisplayEdge[]>(() => {
  const nodeMap = activeNodesMap.value;
  const owners = new Map(
    activeNodes.value.flatMap((n) => n.children.map((child) => [child.key, n] as const)),
  );

  const validEdges = (graph.value?.edges ?? []).flatMap((edge) => {
    const source = owners.get(edge.source);
    const target = owners.get(edge.target);
    return source && target && source.key !== target.key
      ? [{ ...edge, fromKey: source.key, toKey: target.key }]
      : [];
  });

  const outCountMap = new Map<string, number>();
  const inCountMap = new Map<string, number>();
  const outIndexMap = new Map<string, number>();
  const inIndexMap = new Map<string, number>();

  for (const edge of validEdges) {
    outCountMap.set(edge.fromKey, (outCountMap.get(edge.fromKey) ?? 0) + 1);
    inCountMap.set(edge.toKey, (inCountMap.get(edge.toKey) ?? 0) + 1);
  }

  return validEdges.map((edge) => {
    const from = nodeMap.get(edge.fromKey)!;
    const to = nodeMap.get(edge.toKey)!;

    const fromIdx = outIndexMap.get(edge.fromKey) ?? 0;
    outIndexMap.set(edge.fromKey, fromIdx + 1);
    const toIdx = inIndexMap.get(edge.toKey) ?? 0;
    inIndexMap.set(edge.toKey, toIdx + 1);

    const { d, labelX, labelY } = calculateAdaptiveEdge(
      from,
      to,
      fromIdx,
      outCountMap.get(edge.fromKey) ?? 1,
      toIdx,
      inCountMap.get(edge.toKey) ?? 1,
    );

    return {
      key: edge.key,
      source: edge.source,
      target: edge.target,
      label: edge.label,
      evidence: edge.evidence,
      history: edge.history,
      fromKey: edge.fromKey,
      toKey: edge.toKey,
      d,
      labelX,
      labelY,
    };
  });
});

// 5. 鹰眼小地图微缩点阵与视口框计算
const minimapData = computed(() => {
  const nodes = activeNodes.value;
  if (!nodes.length) return { dots: [], lens: null };

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + CARD_WIDTH);
    maxY = Math.max(maxY, n.y + CARD_HEIGHT);
  }

  const spanX = Math.max(100, maxX - minX + 80);
  const spanY = Math.max(80, maxY - minY + 80);
  const scaleX = 120 / spanX;
  const scaleY = 66 / spanY;

  const dots = nodes.map((n) => {
    const isRoot = n.node?.key === graph.value?.root;
    const isSelected = n.node?.key === selectedKey.value;
    return {
      key: n.key,
      x: (n.x - minX + 40) * scaleX,
      y: (n.y - minY + 40) * scaleY,
      color: isRoot ? '#2563eb' : isSelected ? '#3b82f6' : '#94a3b8',
      size: isRoot || isSelected ? 5 : 3,
    };
  });

  const vpW = viewportRef.value?.clientWidth || 800;
  const vpH = viewportRef.value?.clientHeight || 600;

  const visibleLeft = (-panX.value / zoom.value - minX + 40) * scaleX;
  const visibleTop = (-panY.value / zoom.value - minY + 40) * scaleY;
  const visibleW = Math.min(130, Math.max(16, (vpW / zoom.value) * scaleX));
  const visibleH = Math.min(74, Math.max(12, (vpH / zoom.value) * scaleY));

  return {
    dots,
    lens: {
      left: Math.max(0, Math.min(130 - visibleW, visibleLeft)),
      top: Math.max(0, Math.min(74 - visibleH, visibleTop)),
      width: visibleW,
      height: visibleH,
    },
  };
});

// 6. 核心接口加载与展开操作
async function load() {
  controller?.abort();
  const request = ++requestNumber;
  if (!open.value) {
    graph.value = null;
    return;
  }
  if (!query.value?.success) {
    error.value = '联查对象地址无效，请从业务列表重新进入';
    graph.value = null;
    return;
  }
  controller = new AbortController();
  loading.value = true;
  error.value = '';
  graph.value = null;
  unfolded.value = new Set();
  typeFilter.value = [];
  customNodePositions.value = new Map();
  try {
    const data = await getRelations(
      query.value.data.type,
      query.value.data.id,
      history.value,
      'chain',
      1,
      controller.signal,
    );
    if (request !== requestNumber) return;
    graph.value = data;
    selectedKey.value = data.root;
    await nextTick();
    autoCenterAndFit();
  } catch (err) {
    if (request === requestNumber && !controller.signal.aborted)
      error.value = formatApiError(err, '业务关系加载失败');
  } finally {
    if (request === requestNumber) loading.value = false;
  }
}

async function expand(node: RelationNode) {
  if (loading.value || !graph.value) return;
  const request = ++requestNumber;
  controller?.abort();
  controller = new AbortController();
  loading.value = true;
  error.value = '';
  try {
    const data = await getRelations(
      node.type,
      node.id,
      history.value,
      'neighbors',
      more.value.get(node.key) ?? 1,
      controller.signal,
    );
    if (request !== requestNumber || !graph.value) return;
    const nodes = new Map(graph.value.nodes.map((n) => [n.key, n]));
    const edges = new Map(graph.value.edges.map((e) => [e.key, e]));
    data.nodes.forEach((n) => nodes.set(n.key, n));
    data.edges.forEach((e) => edges.set(e.key, e));
    const continuation = new Map(more.value);
    continuation.delete(node.key);
    data.more.forEach((item) => {
      if (item.key === node.key || !nodesByKey.value.has(item.key))
        continuation.set(item.key, item.page);
    });
    graph.value = {
      ...graph.value,
      nodes: [...nodes.values()],
      edges: [...edges.values()],
      more: [...continuation].map(([key, page]) => ({ key, page })),
    };
    ElMessage.success(`已为「${node.label}」展开更多关联节点`);
  } catch (err) {
    if (request === requestNumber && !controller.signal.aborted)
      error.value = formatApiError(err, '更多关系加载失败');
  } finally {
    if (request === requestNumber) loading.value = false;
  }
}

function close() {
  void router.replace({ hash: '' });
  centers.value = [];
}

function focus(node: RelationNode) {
  if (node.key === graph.value?.root) return;
  centers.value.push(route.hash);
  void router.replace({ hash: `#relations/${node.type}/${node.id}` });
}

function previous() {
  const hash = centers.value.pop();
  if (hash) void router.replace({ hash });
}

function autoCenterAndFit() {
  if (!viewportRef.value || !activeNodes.value.length) return;
  const w = viewportRef.value.clientWidth || 900;
  const h = viewportRef.value.clientHeight || 600;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of activeNodes.value) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + CARD_WIDTH);
    maxY = Math.max(maxY, n.y + CARD_HEIGHT);
  }

  const contentW = maxX - minX + 80;
  const contentH = maxY - minY + 80;

  const targetZoom = Math.max(0.42, Math.min(1.0, Math.min(w / contentW, h / contentH)));
  zoom.value = Math.round(targetZoom * 100) / 100;
  panX.value = (w - (maxX + minX) * zoom.value) / 2;
  panY.value = Math.max(20, (h - (maxY + minY) * zoom.value) / 2);
}

function zoomDelta(delta: number) {
  if (!viewportRef.value) return;
  const cx = viewportRef.value.clientWidth / 2;
  const cy = viewportRef.value.clientHeight / 2;
  const newZoom = Math.max(0.35, Math.min(1.8, Math.round((zoom.value + delta) * 100) / 100));
  const scaleRatio = newZoom / zoom.value;
  panX.value = cx - (cx - panX.value) * scaleRatio;
  panY.value = cy - (cy - panY.value) * scaleRatio;
  zoom.value = newZoom;
}

function onWheel(e: WheelEvent) {
  e.preventDefault();
  if (!viewportRef.value) return;
  const rect = viewportRef.value.getBoundingClientRect();
  const mouseX = e.clientX - rect.left;
  const mouseY = e.clientY - rect.top;
  const delta = e.deltaY > 0 ? -0.06 : 0.06;
  const newZoom = Math.max(0.35, Math.min(1.8, Math.round((zoom.value + delta) * 100) / 100));
  const scaleRatio = newZoom / zoom.value;
  panX.value = mouseX - (mouseX - panX.value) * scaleRatio;
  panY.value = mouseY - (mouseY - panY.value) * scaleRatio;
  zoom.value = newZoom;
}

function inspect(item: DisplayNode) {
  if (item.node) selectedKey.value = item.node.key;
  else {
    const next = new Set(unfolded.value);
    next.add(item.type);
    unfolded.value = next;
  }
}

function original(node: RelationNode) {
  if (node.href) void router.push(node.href);
}

function onEdgeLabelClick(edge: DisplayEdge) {
  if (selectedKey.value === edge.source) {
    selectedKey.value = edge.target;
  } else {
    selectedKey.value = edge.source;
  }
}

function toggleSidePanel() {
  isSidePanelOpen.value = !isSidePanelOpen.value;
  setTimeout(autoCenterAndFit, 60);
}

// 7. 鼠标拖动画布与卡片自由调整手势
let isDraggingCanvas = false;
let isDraggingNode = false;
let activeDragItem: DisplayNode | null = null;
let dragStartX = 0;
let dragStartY = 0;
let dragStartPanX = 0;
let dragStartPanY = 0;
let dragStartNodeX = 0;
let dragStartNodeY = 0;
let hasMovedThreshold = false;

function onCanvasPointerDown(e: PointerEvent) {
  if ((e.target as HTMLElement).closest('.relation-card') || (e.target as HTMLElement).closest('button'))
    return;
  isDraggingCanvas = true;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragStartPanX = panX.value;
  dragStartPanY = panY.value;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}

function onCanvasPointerMove(e: PointerEvent) {
  if (isDraggingCanvas) {
    panX.value = dragStartPanX + (e.clientX - dragStartX);
    panY.value = dragStartPanY + (e.clientY - dragStartY);
  }
}

function onCanvasPointerUp() {
  isDraggingCanvas = false;
}

function onNodePointerDown(e: PointerEvent, item: DisplayNode) {
  if ((e.target as HTMLElement).closest('button') || (e.target as HTMLElement).closest('a')) return;
  isDraggingNode = true;
  activeDragItem = item;
  hasMovedThreshold = false;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragStartNodeX = item.x;
  dragStartNodeY = item.y;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}

function onNodePointerMove(e: PointerEvent) {
  if (isDraggingNode && activeDragItem) {
    const dx = (e.clientX - dragStartX) / zoom.value;
    const dy = (e.clientY - dragStartY) / zoom.value;
    if (Math.hypot(dx, dy) > 3) {
      hasMovedThreshold = true;
    }
    const nextMap = new Map(customNodePositions.value);
    nextMap.set(activeDragItem.key, {
      x: Math.round(dragStartNodeX + dx),
      y: Math.round(dragStartNodeY + dy),
    });
    customNodePositions.value = nextMap;
  }
}

function onNodePointerUp(_e: PointerEvent, item: DisplayNode) {
  if (isDraggingNode) {
    if (!hasMovedThreshold) {
      inspect(item);
    }
    isDraggingNode = false;
    activeDragItem = null;
  }
}

// 卡片快捷菜单
function handleQuickAction(command: string, item: DisplayNode) {
  if (!item.node) return;
  if (command === 'center') {
    focus(item.node);
  } else if (command === 'expand') {
    void expand(item.node);
  } else if (command === 'original') {
    original(item.node);
  } else if (command === 'copy') {
    void navigator.clipboard?.writeText(item.node.id);
    ElMessage.success(`已复制编号: ${item.node.id}`);
  }
}

// 搜索高亮匹配判断
function isNodeSearchMatch(item: DisplayNode): boolean {
  if (!searchQuery.value) return true;
  const q = searchQuery.value.trim().toLowerCase();
  return (
    item.label.toLowerCase().includes(q) ||
    item.key.toLowerCase().includes(q) ||
    (item.node?.id ? item.node.id.toLowerCase().includes(q) : false)
  );
}

watch(
  () => route.hash,
  (_value, old) => {
    if (!old?.startsWith('#relations/')) {
      history.value = false;
      centers.value = [];
      listMode.value = window.innerWidth < 900;
    }
    void load();
  },
  { immediate: true },
);

watch(history, () => void load());

onMounted(() => {
  window.addEventListener('resize', autoCenterAndFit);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', autoCenterAndFit);
  ++requestNumber;
  controller?.abort();
});
</script>

<template>
  <el-dialog
    :model-value="open"
    fullscreen
    :show-close="false"
    class="relations-dialog"
    @close="close"
  >
    <!-- 顶部主导航 -->
    <template #header>
      <div class="relations-header">
        <div class="relations-header-left">
          <div class="relations-logo-badge">CRM</div>
          <div>
            <div class="relations-header-title-row">
              <strong class="relations-header-title">全局联查全景探索</strong>
              <span class="relations-header-mode-tag">
                阶段泳道推进型 · 自由画板 · 动态避让
              </span>
            </div>
            <div class="relations-header-desc">
              按客户方向、商机需求、合同回款、采购收货、库存出库、交付售后 6 大阶段推进，支持拖拽画布与卡片微调。
            </div>
          </div>
        </div>
        <el-button @click="close">返回业务列表</el-button>
      </div>
    </template>

    <div class="relations-shell">
      <!-- 统一工具操作条 -->
      <div class="relations-toolbar">
        <div class="toolbar-left-group">
          <!-- 上一中心按钮（带深度徽标） -->
          <el-button
            :disabled="!centers.length || loading"
            class="toolbar-btn-action"
            @click="previous"
          >
            <svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="margin-right: 4px;">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            上一中心
            <span v-if="centers.length" class="history-count-badge">{{ centers.length }}</span>
          </el-button>

          <span class="toolbar-divider">|</span>

          <!-- 当前中心实体徽标 -->
          <div class="center-entity-pill">
            <span class="center-live-dot" />
            <span class="center-entity-title">{{ root ? root.label : '加载中…' }}</span>
            <span v-if="root" class="center-entity-status">{{ status(root) }}</span>
          </div>

          <span class="toolbar-divider">|</span>

          <span class="summary-metrics" v-if="graph">
            已加载 <strong>{{ graph.nodes.length }}</strong> 实体 / <strong>{{ graph.edges.length }}</strong> 关系
          </span>
        </div>

        <div class="toolbar-right-group">
          <el-input
            v-model="searchQuery"
            placeholder="搜索编号/名称…"
            clearable
            size="small"
            style="width: 140px;"
          />

          <el-switch
            v-model="history"
            active-text="包含历史"
            :disabled="loading"
          />

          <el-select
            v-model="typeFilter"
            multiple
            collapse-tags
            placeholder="全部类型"
            clearable
            size="small"
            style="width: 150px"
          >
            <el-option
              v-for="type in types"
              :key="type"
              :label="RELATION_ENTITY_LABELS[type]"
              :value="type"
            />
          </el-select>

          <span class="toolbar-divider">|</span>

          <el-radio-group v-model="listMode" size="small">
            <el-radio-button :value="false">关系图</el-radio-button>
            <el-radio-button :value="true">列表</el-radio-button>
          </el-radio-group>

          <div v-if="!listMode" class="zoom-control-group">
            <button class="zoom-btn" title="缩小" @click="zoomDelta(-0.08)">−</button>
            <span class="zoom-value-text">{{ Math.round(zoom * 100) }}%</span>
            <button class="zoom-btn" title="放大" @click="zoomDelta(0.08)">＋</button>
            <button class="zoom-btn-center" title="自适应居中" @click="autoCenterAndFit">居中</button>
          </div>

          <button class="btn-toggle-side" @click="toggleSidePanel">
            {{ isSidePanelOpen ? '收起侧栏' : '展开侧栏' }}
          </button>
        </div>
      </div>

      <!-- 错误提示 -->
      <div v-if="error" class="relations-error" role="alert">
        {{ error }} <el-button link type="primary" @click="load">重新加载</el-button>
      </div>

      <!-- 加载中遮罩 -->
      <div v-if="loading && !graph" class="relations-loading" role="status">
        <span class="center-live-dot" /> 正在根据真实登记事实依据追溯业务全景…
      </div>

      <!-- 主体工作区 -->
      <div v-if="graph" class="relations-main-body">
        <!-- 1. 关系图自由交互画布 -->
        <div
          v-if="!listMode"
          ref="viewportRef"
          class="canvas-viewport"
          @pointerdown="onCanvasPointerDown"
          @pointermove="onCanvasPointerMove"
          @pointerup="onCanvasPointerUp"
          @wheel="onWheel"
        >
          <!-- 顶部浮动操作提示 -->
          <div class="floating-tips">
            <span style="color:#10b981; font-weight:bold;">●</span> 可按住空白处拖动画布 · 按住卡片自由挪动微调 · 滚轮缩放
          </div>

          <!-- 平移缩放主变换层 -->
          <div
            class="transform-layer"
            :style="{
              transform: `translate(${panX}px, ${panY}px) scale(${zoom})`,
              transformOrigin: '0 0',
            }"
          >
            <!-- 泳道背景列容器 -->
            <div class="lanes-layer">
              <div
                v-for="lane in baseTopology.lanes"
                :key="lane.name"
                class="lane-col"
                :style="{ width: `${CARD_WIDTH + 24}px`, marginLeft: '12px' }"
              >
                <div class="lane-title-box">
                  <span>{{ lane.name }}</span>
                  <span class="lane-count-badge">{{ lane.count }}</span>
                </div>
              </div>
            </div>

            <!-- 智能自适应 SVG 连线层 -->
            <svg
              :width="baseTopology.width"
              :height="baseTopology.height"
              class="svg-edges-layer"
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="arrow-normal"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#94a3b8" />
                </marker>
                <marker
                  id="arrow-active"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#2563eb" />
                </marker>
              </defs>

              <g
                v-for="edge in activeEdges"
                :key="edge.key"
                class="relation-edge-group"
                :class="{
                  'is-related': edge.source === selectedKey || edge.target === selectedKey,
                  'is-hovered': edge.key === hoveredEdgeKey,
                  'is-history': edge.history,
                }"
                @mouseenter="hoveredEdgeKey = edge.key"
                @mouseleave="hoveredEdgeKey = ''"
              >
                <!-- 隐形加粗触控区 -->
                <path :d="edge.d" class="edge-hitbox" />
                <!-- 连线路径 -->
                <path
                  :d="edge.d"
                  class="edge-line"
                  :marker-end="
                    edge.key === hoveredEdgeKey || edge.source === selectedKey || edge.target === selectedKey
                      ? 'url(#arrow-active)'
                      : 'url(#arrow-normal)'
                  "
                />
                <!-- 独立防遮挡白底背景胶囊标签 -->
                <g
                  class="edge-label-capsule"
                  :transform="`translate(${edge.labelX}, ${edge.labelY})`"
                  @click.stop="onEdgeLabelClick(edge)"
                >
                  <rect
                    :x="-((edge.label.length * 11 + 14) / 2)"
                    :y="-8.5"
                    :width="edge.label.length * 11 + 14"
                    height="17"
                    rx="3"
                    ry="3"
                    class="edge-label-bg"
                  />
                  <text x="0" y="3.5" text-anchor="middle" class="edge-label-text">
                    {{ edge.label }}
                  </text>
                </g>
              </g>
            </svg>

            <!-- 节点卡片容器 -->
            <div class="nodes-layer">
              <div
                v-for="item in activeNodes"
                :key="item.key"
                :id="`node-${item.key}`"
                class="node-card"
                :class="{
                  'is-center': item.node?.key === graph.root,
                  'is-selected': item.node?.key === selectedKey,
                  'is-group': !item.node,
                  'is-history': item.node?.history,
                }"
                :style="{
                  left: `${item.x}px`,
                  top: `${item.y}px`,
                  width: `${CARD_WIDTH}px`,
                  height: `${CARD_HEIGHT}px`,
                  opacity: isNodeSearchMatch(item) ? 1 : 0.22,
                }"
                @pointerdown="onNodePointerDown($event, item)"
                @pointermove="onNodePointerMove"
                @pointerup="onNodePointerUp($event, item)"
                @dblclick="item.node && focus(item.node)"
              >
                <!-- 卡片顶部 -->
                <div class="node-card-top">
                  <span
                    class="node-badge"
                    :style="{
                      background: getEntityConfig(item.type).bg,
                      color: getEntityConfig(item.type).text,
                    }"
                  >
                    {{ RELATION_ENTITY_LABELS[item.type] }}
                  </span>

                  <div class="node-card-top-right">
                    <span v-if="item.node?.key === graph.root" class="node-root-pill">中心</span>
                    <span v-else-if="item.node" class="node-status-text">{{ status(item.node) }}</span>

                    <!-- 卡片操作快捷菜单 ••• -->
                    <el-dropdown
                      v-if="item.node"
                      trigger="click"
                      @command="handleQuickAction($event, item)"
                      @click.stop
                    >
                      <button class="node-menu-btn" title="快捷操作">•••</button>
                      <template #dropdown>
                        <el-dropdown-menu>
                          <el-dropdown-item v-if="item.node.key !== graph.root" command="center">设为新中心</el-dropdown-item>
                          <el-dropdown-item v-if="more.has(item.node.key)" command="expand">继续发散展开</el-dropdown-item>
                          <el-dropdown-item v-if="item.node.href" command="original">查看原业务单据</el-dropdown-item>
                          <el-dropdown-item command="copy">复制实体编号</el-dropdown-item>
                        </el-dropdown-menu>
                      </template>
                    </el-dropdown>
                  </div>
                </div>

                <!-- 卡片标题 -->
                <div class="node-title" :title="item.label">{{ item.label }}</div>

                <!-- 卡片底栏 -->
                <div class="node-footer">
                  <span v-if="!item.node" class="node-group-hint">点击展开此分组</span>
                  <span v-else class="node-id-text">#{{ item.node.id }}</span>

                  <a
                    v-if="item.node && item.node.key !== graph.root"
                    class="btn-set-center-link"
                    @click.stop="focus(item.node)"
                  >
                    设为中心
                  </a>
                </div>
              </div>
            </div>
          </div>

          <!-- 底部左侧图例 -->
          <div class="bottom-legend">
            <div class="legend-item"><span class="legend-dot" style="background:#2563eb;" /><span>当前中心</span></div>
            <div class="legend-item"><span class="legend-dot" style="background:#10b981;" /><span>已生效/完成</span></div>
            <div class="legend-item"><span class="legend-dot" style="background:#f59e0b;" /><span>执行中/待办</span></div>
            <span style="color:#cbd5e1;">|</span>
            <div class="legend-item"><span style="width:12px; height:2px; background:#94a3b8; display:inline-block;" /><span>业务关联</span></div>
            <div class="legend-item"><span style="width:12px; height:1px; border-top:1px dashed #94a3b8; display:inline-block;" /><span style="color:#94a3b8;">历史信息</span></div>
          </div>

          <!-- 底部右侧鹰眼小地图 -->
          <div class="minimap-box">
            <div class="minimap-canvas">
              <div
                v-for="dot in minimapData.dots"
                :key="dot.key"
                class="minimap-dot"
                :style="{
                  left: `${dot.x}px`,
                  top: `${dot.y}px`,
                  width: `${dot.size}px`,
                  height: `${dot.size}px`,
                  background: dot.color,
                }"
              />
              <div
                v-if="minimapData.lens"
                class="minimap-viewport"
                :style="{
                  left: `${minimapData.lens.left}px`,
                  top: `${minimapData.lens.top}px`,
                  width: `${minimapData.lens.width}px`,
                  height: `${minimapData.lens.height}px`,
                }"
              />
            </div>
            <div class="minimap-footer">
              <span>鹰眼全景</span>
              <span style="cursor:pointer; color:#2563eb;" @click="autoCenterAndFit">居中适应</span>
            </div>
          </div>
        </div>

        <!-- 2. 关系列表视图 -->
        <div v-else class="list-view-container">
          <div class="list-view-inner">
            <div class="list-view-header">
              <div>
                <h3 style="font-size:14px; font-weight:700; color:#0f172a;">关系列表模式</h3>
                <p style="font-size:11.5px; color:#64748b; margin-top:2px;">
                  按系统底层登记事实（Evidence）精确对齐，支持快捷设为中心与详情穿透
                </p>
              </div>
              <span style="font-size:11px; color:#94a3b8; font-family:monospace;">
                共 {{ graph.nodes.length }} 项已授权记录
              </span>
            </div>

            <el-table
              :data="graph.nodes.filter((n) => !typeFilter.length || typeFilter.includes(n.type) || n.key === graph?.root)"
              style="width: 100%"
              @row-click="(row: RelationNode) => (selectedKey = row.key)"
            >
              <el-table-column label="对象类型" width="120">
                <template #default="{ row }">
                  <span
                    class="node-badge"
                    :style="{
                      background: getEntityConfig(row.type).bg,
                      color: getEntityConfig(row.type).text,
                    }"
                  >
                    {{ RELATION_ENTITY_LABELS[row.type as RelationEntityType] }}
                  </span>
                </template>
              </el-table-column>

              <el-table-column prop="label" label="业务实体" min-width="260">
                <template #default="{ row }">
                  <div style="font-weight:600; color:#0f172a;">
                    {{ row.label }}
                    <span v-if="row.key === graph?.root" class="node-root-pill" style="margin-left:4px;">中心</span>
                  </div>
                  <div style="font-size:10px; color:#94a3b8; font-family:monospace;">ID: #{{ row.id }}</div>
                </template>
              </el-table-column>

              <el-table-column label="当前状态" width="120">
                <template #default="{ row }">
                  <span class="table-status-pill">{{ status(row) }}</span>
                </template>
              </el-table-column>

              <el-table-column label="操作" width="180" align="right">
                <template #default="{ row }">
                  <el-button link type="primary" @click.stop="selectedKey = row.key">详情</el-button>
                  <el-button
                    v-if="row.key !== graph?.root"
                    link
                    type="primary"
                    style="font-weight:600;"
                    @click.stop="focus(row)"
                  >
                    设为中心
                  </el-button>
                  <el-button v-if="row.href" link @click.stop="original(row)">查看单据</el-button>
                </template>
              </el-table-column>
            </el-table>
          </div>
        </div>

        <!-- 3. 右侧深度业务抽屉（可折叠 4-Tab 工作台） -->
        <aside
          class="side-panel"
          :class="{ 'is-collapsed': !isSidePanelOpen }"
        >
          <!-- 头部卡片 -->
          <div class="side-header" v-if="selected">
            <div class="side-header-top">
              <div class="side-header-left">
                <div
                  class="side-avatar-icon"
                  :style="{
                    background: getEntityConfig(selected.type).bg,
                    color: getEntityConfig(selected.type).text,
                  }"
                >
                  {{ getEntityConfig(selected.type).initial }}
                </div>
                <div>
                  <span class="side-entity-type-badge">{{ RELATION_ENTITY_LABELS[selected.type] }}</span>
                  <div class="side-entity-title" :title="selected.label">{{ selected.label }}</div>
                </div>
              </div>
              <span class="side-status-pill">{{ status(selected) }}</span>
            </div>

            <!-- 操作按钮 -->
            <div class="side-action-row">
              <button
                class="btn-primary-action"
                :disabled="selected.key === graph.root"
                @click="focus(selected)"
              >
                {{ selected.key === graph.root ? '已是当前中心' : '设为中心' }}
              </button>
              <button
                v-if="selected.href"
                class="btn-secondary-action"
                @click="original(selected)"
              >
                查看原记录
              </button>
            </div>

            <!-- 发散展开按钮 -->
            <div v-if="more.has(selected.key)" style="margin-top: 6px;">
              <button
                class="btn-expand-more"
                :disabled="loading"
                @click="expand(selected)"
              >
                ＋ 发散展开更多关联 (第 {{ more.get(selected.key) }} 页)
              </button>
            </div>
          </div>

          <!-- 四大业务 Tab 切换器 -->
          <div class="side-tabs">
            <button
              class="side-tab-btn"
              :class="{ active: activeDetailTab === 'base' }"
              @click="activeDetailTab = 'base'"
            >
              基本信息
            </button>
            <button
              class="side-tab-btn"
              :class="{ active: activeDetailTab === 'relations' }"
              @click="activeDetailTab = 'relations'"
            >
              关联 ({{ selectedEdges.length }})
            </button>
            <button
              class="side-tab-btn"
              :class="{ active: activeDetailTab === 'data' }"
              @click="activeDetailTab = 'data'"
            >
              业务数据
            </button>
            <button
              class="side-tab-btn"
              :class="{ active: activeDetailTab === 'audit' }"
              @click="activeDetailTab = 'audit'"
            >
              操作记录
            </button>
          </div>

          <!-- Tab 内容区 -->
          <div class="side-content" v-if="selected">
            <!-- 1. 基本信息 -->
            <div v-if="activeDetailTab === 'base'">
              <div class="info-card">
                <div class="info-row">
                  <span class="info-label">实体编号:</span>
                  <span class="info-value font-mono">#{{ selected.id }}</span>
                </div>
                <div class="info-row">
                  <span class="info-label">对象类型:</span>
                  <span class="info-value">{{ RELATION_ENTITY_LABELS[selected.type] }}</span>
                </div>
                <div class="info-row">
                  <span class="info-label">当前状态:</span>
                  <span class="info-value">{{ status(selected) }}</span>
                </div>
                <div class="info-row" v-if="selected.history">
                  <span class="info-label">记录属性:</span>
                  <span class="info-value" style="color:#d97706;">历史归档 / 已冲销</span>
                </div>
              </div>

              <!-- 价格分析专项入口卡片 -->
              <div
                v-if="
                  (selected.type === 'product' || selected.type === 'contract') &&
                  auth.canView('contract') &&
                  auth.canViewContractField('canViewAmount')
                "
                class="pricing-analysis-card"
              >
                <div>
                  <strong style="color:#1e40af; font-size:11px; display:block;">价格分析专项入口</strong>
                  <span style="font-size:9.5px; color:#2563eb;">已授权查看该维度的价格走势与明细</span>
                </div>
                <button
                  class="btn-pricing-jump"
                  @click="
                    router.push(
                      selected.type === 'product'
                        ? `/system/pricing-analysis?productId=${selected.id}`
                        : `/system/pricing-analysis`
                    )
                  "
                >
                  进入分析 →
                </button>
              </div>

              <div class="info-desc-box">
                <span class="info-desc-title">说明与依据:</span>
                <p class="info-desc-body">
                  当前实体由服务端根据数据模型真实外键与登记流水加载。可在上方“查看原记录”直接跳转对应业务单据。
                </p>
              </div>
            </div>

            <!-- 2. 直接关联对象清单 -->
            <div v-else-if="activeDetailTab === 'relations'">
              <div class="relations-tab-hint">
                <span>直接关联链路清单 ({{ selectedEdges.length }})</span>
                <span style="color:#2563eb; font-weight:600;">Evidence 依据</span>
              </div>
              <div class="direct-relations-list">
                <div
                  v-for="edge in selectedEdges"
                  :key="edge.key"
                  class="relation-item-card"
                  @click="selectedKey = edge.source === selectedKey ? edge.target : edge.source"
                >
                  <div class="relation-item-top">
                    <span class="relation-item-name">
                      {{ nodesByKey.get(edge.source === selectedKey ? edge.target : edge.source)?.label }}
                    </span>
                    <span class="relation-item-action-badge">{{ edge.label }}</span>
                  </div>
                  <div class="relation-item-evidence">
                    依据：{{ evidenceLabel(edge.evidence) }}
                    <small v-if="edge.history" style="color:#d97706; margin-left:4px;">(历史)</small>
                  </div>
                </div>

                <div v-if="!selectedEdges.length" class="empty-hint-text">
                  当前范围内未找到直接可见关联。可开启“包含历史”查看历史关系。
                </div>
              </div>
            </div>

            <!-- 3. 业务数据 -->
            <div v-else-if="activeDetailTab === 'data'">
              <div class="info-card">
                <span style="font-weight:700; color:#0f172a; display:block; margin-bottom:6px;">
                  单一事实源核算上下文
                </span>
                <div class="info-row">
                  <span class="info-label">核算口径:</span>
                  <span class="info-value">物理数据模型绑定</span>
                </div>
                <div class="info-row">
                  <span class="info-label">数据权限:</span>
                  <span class="info-value">受当前账号模块权限控制</span>
                </div>
                <div class="info-row">
                  <span class="info-label">关联单据:</span>
                  <span class="info-value font-mono">#{{ selected.id }}</span>
                </div>
              </div>
              <p class="info-footnote-text">
                注：金额、毛利与付款进展均严格由各核心模块单一权威服务实时核算，联查仅透视登记关系，不跨权暴露未授权敏感字段。
              </p>
            </div>

            <!-- 4. 操作记录 -->
            <div v-else-if="activeDetailTab === 'audit'">
              <div class="audit-timeline">
                <div class="audit-timeline-item">
                  <span class="audit-dot" />
                  <span class="audit-time">当前实体状态</span>
                  <span class="audit-desc">{{ status(selected) }}</span>
                </div>
                <div class="audit-timeline-item" v-if="selected.history">
                  <span class="audit-dot" style="background:#f59e0b;" />
                  <span class="audit-time">生命周期变更</span>
                  <span class="audit-desc">已标记为历史 / 归档记录</span>
                </div>
                <div class="audit-timeline-item">
                  <span class="audit-dot" style="background:#cbd5e1;" />
                  <span class="audit-time">真实登记追溯</span>
                  <span class="audit-desc">通过全局联查正向与反向溯源索引定位</span>
                </div>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  </el-dialog>
</template>

<style>
.relations-dialog {
  padding: 0 !important;
  background: #f1f5f9 !important;
}
.relations-dialog .el-dialog__header {
  margin: 0;
  padding: 8px 16px;
  border-bottom: 1px solid #e2e8f0;
  background: #ffffff;
}
.relations-dialog .el-dialog__body {
  padding: 0;
  max-height: none;
  flex: 1;
}
.el-overlay-dialog .relations-dialog.el-dialog {
  width: 100vw !important;
  max-height: 100dvh;
  height: 100dvh;
  margin: 0 !important;
  border-radius: 0;
}
</style>

<style scoped>
/* 顶部导航 */
.relations-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.relations-header-left {
  display: flex;
  align-items: center;
  gap: 10px;
}
.relations-logo-badge {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: #2563eb;
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 11px;
}
.relations-header-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.relations-header-title {
  font-size: 13px;
  color: #0f172a;
}
.relations-header-mode-tag {
  font-size: 9.5px;
  padding: 1px 6px;
  background: #eff6ff;
  color: #1d4ed8;
  border: 1px solid #bfdbfe;
  border-radius: 3px;
  font-weight: 600;
}
.relations-header-desc {
  font-size: 10.5px;
  color: #64748b;
  margin-top: 1px;
}

/* 壳与操作栏 */
.relations-shell {
  display: flex;
  flex-direction: column;
  height: calc(100vh - 50px);
  overflow: hidden;
  background: #f1f5f9;
}
.relations-toolbar {
  background: #ffffff;
  border-bottom: 1px solid #e2e8f0;
  padding: 6px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  z-index: 25;
  font-size: 11.5px;
  white-space: nowrap;
  gap: 12px;
}
.toolbar-left-group,
.toolbar-right-group {
  display: flex;
  align-items: center;
  gap: 8px;
}
.toolbar-divider {
  color: #cbd5e1;
}
.toolbar-btn-action {
  font-size: 11.5px;
  padding: 4px 9px;
  height: 28px;
}
.history-count-badge {
  margin-left: 4px;
  padding: 0 4px;
  background: #dbeafe;
  color: #1e40af;
  border-radius: 10px;
  font-size: 9px;
  font-weight: 700;
}
.center-entity-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1e40af;
  padding: 2px 8px;
  border-radius: 5px;
  font-weight: 600;
  font-size: 11.5px;
}
.center-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #2563eb;
  display: inline-block;
}
.center-entity-title {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.center-entity-status {
  font-size: 9.5px;
  font-weight: 400;
  background: #dbeafe;
  padding: 1px 4px;
  border-radius: 3px;
}
.summary-metrics {
  color: #64748b;
  font-size: 11px;
}
.summary-metrics strong {
  color: #0f172a;
}
.zoom-control-group {
  display: flex;
  align-items: center;
  gap: 2px;
  border: 1px solid #cbd5e1;
  padding: 1px 4px;
  border-radius: 4px;
  background: #ffffff;
  height: 26px;
}
.zoom-btn {
  border: none;
  background: transparent;
  cursor: pointer;
  font-weight: 700;
  padding: 0 4px;
  color: #334155;
}
.zoom-value-text {
  font-family: monospace;
  width: 32px;
  text-align: center;
  font-size: 10.5px;
  color: #0f172a;
}
.zoom-btn-center {
  border: none;
  background: transparent;
  color: #2563eb;
  cursor: pointer;
  font-size: 10px;
  font-weight: 600;
  margin-left: 2px;
}
.btn-toggle-side {
  padding: 4px 8px;
  border-radius: 4px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #334155;
  font-size: 11px;
  cursor: pointer;
}
.btn-toggle-side:hover {
  background: #f8fafc;
}

/* 主体工作区 */
.relations-main-body {
  flex: 1;
  display: flex;
  overflow: hidden;
  position: relative;
}

/* 1. 画布区域 */
.canvas-viewport {
  flex: 1;
  height: 100%;
  overflow: hidden;
  position: relative;
  cursor: grab;
  background-color: #f8fafc;
  background-size: 20px 20px;
  background-image: radial-gradient(circle, #e2e8f0 1.2px, transparent 1.2px);
  user-select: none;
}
.canvas-viewport:active {
  cursor: grabbing;
}
.floating-tips {
  position: absolute;
  top: 10px;
  left: 12px;
  z-index: 20;
  background: rgba(255, 255, 255, 0.92);
  border: 1px solid #e2e8f0;
  padding: 3px 8px;
  border-radius: 4px;
  font-size: 10.5px;
  color: #64748b;
  pointer-events: none;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
}
.transform-layer {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.lanes-layer {
  position: absolute;
  top: 0;
  left: 0;
  display: flex;
  pointer-events: none;
  padding-top: 8px;
}
.lane-col {
  border-right: 1px dashed #cbd5e1;
  height: 1600px;
  padding: 0 8px;
  display: flex;
  flex-direction: column;
}
.lane-title-box {
  background: #e2e8f0;
  padding: 3px 8px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  color: #475569;
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.lane-count-badge {
  background: #ffffff;
  padding: 0 4px;
  border-radius: 10px;
  font-family: monospace;
  font-size: 9.5px;
}

/* 连线与文字胶囊 */
.svg-edges-layer {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
  overflow: visible;
}
.relation-edge-group {
  cursor: pointer;
  pointer-events: auto;
}
.relation-edge-group .edge-hitbox {
  fill: none;
  stroke: transparent;
  stroke-width: 14;
}
.relation-edge-group .edge-line {
  fill: none;
  stroke: #94a3b8;
  stroke-width: 1.4;
  transition: stroke 0.15s ease, stroke-width 0.15s ease;
}
.relation-edge-group.is-related .edge-line {
  stroke: #2563eb;
  stroke-width: 2.2;
}
.relation-edge-group.is-hovered .edge-line {
  stroke: #1d4ed8;
  stroke-width: 2.6;
}
.relation-edge-group.is-history .edge-line {
  stroke-dasharray: 4 3;
}
.edge-label-capsule {
  cursor: pointer;
}
.edge-label-bg {
  fill: #ffffff;
  stroke: #cbd5e1;
  stroke-width: 1;
  transition: stroke 0.15s;
}
.relation-edge-group.is-related .edge-label-bg,
.relation-edge-group.is-hovered .edge-label-bg {
  stroke: #93c5fd;
  fill: #eff6ff;
}
.edge-label-text {
  font-size: 10px;
  font-weight: 500;
  fill: #334155;
  user-select: none;
}
.relation-edge-group.is-related .edge-label-text,
.relation-edge-group.is-hovered .edge-label-text {
  fill: #1d4ed8;
  font-weight: 700;
}

/* 节点卡片 */
.nodes-layer {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: auto;
}
.node-card {
  position: absolute;
  border-radius: 7px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  padding: 8px 10px;
  cursor: grab;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
  transition: box-shadow 0.15s, border-color 0.15s, opacity 0.15s;
  user-select: none;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  box-sizing: border-box;
}
.node-card:active {
  cursor: grabbing;
}
.node-card:hover {
  box-shadow: 0 4px 8px -1px rgba(0, 0, 0, 0.08);
  border-color: #94a3b8;
}
.node-card.is-center {
  border-color: #3b82f6 !important;
  box-shadow: 0 0 0 2px #2563eb, 0 6px 12px -2px rgba(37, 99, 235, 0.2) !important;
  z-index: 20;
}
.node-card.is-selected {
  border-color: #60a5fa !important;
  box-shadow: 0 0 0 2px #60a5fa !important;
  z-index: 15;
}
.node-card.is-group {
  background: #f8fafc;
  border-style: dashed;
}
.node-card.is-history {
  opacity: 0.85;
  border-style: dashed;
}
.node-card-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.node-badge {
  font-size: 9.5px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 3px;
}
.node-card-top-right {
  display: flex;
  align-items: center;
  gap: 4px;
}
.node-root-pill {
  font-size: 8.5px;
  background: #2563eb;
  color: #ffffff;
  padding: 0 4px;
  border-radius: 8px;
  font-weight: 700;
}
.node-status-text {
  font-size: 9.5px;
  color: #64748b;
  max-width: 80px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.node-menu-btn {
  border: none;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
  font-size: 11px;
  padding: 0 2px;
}
.node-menu-btn:hover {
  color: #334155;
}
.node-title {
  font-size: 12px;
  font-weight: 700;
  color: #0f172a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin: 2px 0;
}
.node-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 10px;
  color: #64748b;
}
.node-id-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 120px;
  color: #94a3b8;
  font-family: monospace;
}
.node-group-hint {
  color: #2563eb;
  font-weight: 500;
}
.btn-set-center-link {
  color: #2563eb;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}
.btn-set-center-link:hover {
  text-decoration: underline;
}

/* 图例与小地图 */
.bottom-legend {
  position: absolute;
  bottom: 12px;
  left: 12px;
  z-index: 20;
  background: rgba(255, 255, 255, 0.95);
  border: 1px solid #e2e8f0;
  padding: 4px 10px;
  border-radius: 5px;
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 10.5px;
  color: #475569;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.legend-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.minimap-box {
  position: absolute;
  bottom: 12px;
  right: 12px;
  z-index: 20;
  background: rgba(255, 255, 255, 0.95);
  border: 1px solid #cbd5e1;
  padding: 4px;
  border-radius: 6px;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
}
.minimap-canvas {
  width: 130px;
  height: 74px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  position: relative;
  overflow: hidden;
  border-radius: 3px;
}
.minimap-dot {
  position: absolute;
  border-radius: 50%;
}
.minimap-viewport {
  position: absolute;
  border: 1.5px solid #2563eb;
  background: rgba(37, 99, 235, 0.12);
  pointer-events: none;
}
.minimap-footer {
  display: flex;
  justify-content: space-between;
  font-size: 9.5px;
  color: #94a3b8;
  margin-top: 2px;
}

/* 2. 列表视图 */
.list-view-container {
  flex: 1;
  height: 100%;
  overflow-y: auto;
  background: #ffffff;
  padding: 16px 20px;
}
.list-view-inner {
  max-width: 960px;
  margin: 0 auto;
}
.list-view-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.table-status-pill {
  background: #f1f5f9;
  padding: 1px 6px;
  border-radius: 10px;
  font-size: 10px;
  color: #475569;
}

/* 3. 抽屉区域 */
.side-panel {
  width: 320px;
  background: #ffffff;
  border-left: 1px solid #e2e8f0;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  z-index: 25;
  transition: width 0.18s ease;
}
.side-panel.is-collapsed {
  width: 0;
  overflow: hidden;
  border-left: none;
}
.side-header {
  padding: 12px 14px;
  background: #f8fafc;
  border-bottom: 1px solid #e2e8f0;
}
.side-header-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 8px;
}
.side-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
}
.side-avatar-icon {
  width: 24px;
  height: 24px;
  border-radius: 4px;
  font-weight: 700;
  font-size: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.side-entity-type-badge {
  font-size: 9px;
  font-weight: 700;
  color: #2563eb;
  text-transform: uppercase;
}
.side-entity-title {
  font-size: 12px;
  font-weight: 700;
  color: #0f172a;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.side-status-pill {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 10px;
  background: #ecfdf5;
  color: #047857;
  font-weight: 600;
  border: 1px solid #a7f3d0;
}
.side-action-row {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}
.btn-primary-action {
  flex: 1;
  padding: 6px 12px;
  background: #2563eb;
  color: #ffffff;
  border: none;
  border-radius: 5px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s;
}
.btn-primary-action:hover:not(:disabled) {
  background: #1d4ed8;
}
.btn-primary-action:disabled {
  background: #e2e8f0;
  color: #94a3b8;
  cursor: default;
}
.btn-secondary-action {
  padding: 6px 10px;
  border-radius: 5px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #334155;
  font-size: 11.5px;
  cursor: pointer;
}
.btn-secondary-action:hover {
  background: #f8fafc;
}
.btn-expand-more {
  width: 100%;
  padding: 4px 6px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  border-radius: 4px;
  color: #1d4ed8;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
}
.btn-expand-more:hover:not(:disabled) {
  background: #dbeafe;
}
.btn-expand-more:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* Tabs */
.side-tabs {
  display: flex;
  border-bottom: 1px solid #e2e8f0;
  background: #ffffff;
  font-size: 11px;
}
.side-tab-btn {
  flex: 1;
  text-align: center;
  padding: 8px 0;
  border: none;
  background: transparent;
  color: #64748b;
  font-weight: 500;
  cursor: pointer;
  border-bottom: 2px solid transparent;
}
.side-tab-btn.active {
  color: #2563eb;
  font-weight: 600;
  border-bottom-color: #2563eb;
}
.side-content {
  flex: 1;
  overflow-y: auto;
  padding: 12px 14px;
  font-size: 11.5px;
}

/* 卡片详情样式 */
.info-card {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 8px 10px;
  margin-bottom: 10px;
}
.info-row {
  display: flex;
  justify-content: space-between;
  padding: 4px 0;
  border-bottom: 1px solid #f1f5f9;
}
.info-row:last-child {
  border-bottom: none;
}
.info-label {
  color: #64748b;
}
.info-value {
  font-weight: 500;
  color: #0f172a;
}
.font-mono {
  font-family: monospace;
}
.pricing-analysis-card {
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  border-radius: 5px;
  padding: 6px 8px;
  margin-bottom: 8px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.btn-pricing-jump {
  padding: 3px 6px;
  background: #ffffff;
  border: 1px solid #93c5fd;
  border-radius: 3px;
  color: #1d4ed8;
  font-size: 9.5px;
  font-weight: 600;
  cursor: pointer;
}
.info-desc-box {
  font-size: 10.5px;
  color: #64748b;
  margin-top: 6px;
}
.info-desc-title {
  font-weight: 600;
  display: block;
  margin-bottom: 2px;
}
.info-desc-body {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 4px;
  padding: 6px;
  line-height: 1.45;
  color: #334155;
}
.relations-tab-hint {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 10px;
  color: #64748b;
}
.direct-relations-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.relation-item-card {
  padding: 6px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 4px;
  background: #ffffff;
  cursor: pointer;
  transition: border-color 0.12s, background 0.12s;
}
.relation-item-card:hover {
  border-color: #93c5fd;
  background: #f0f7ff;
}
.relation-item-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.relation-item-name {
  font-weight: 600;
  color: #0f172a;
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 180px;
}
.relation-item-action-badge {
  font-size: 9px;
  background: #f1f5f9;
  padding: 0 4px;
  border-radius: 3px;
  color: #2563eb;
  font-weight: 600;
}
.relation-item-evidence {
  font-size: 9.5px;
  color: #94a3b8;
  font-family: monospace;
  margin-top: 3px;
}
.empty-hint-text {
  font-size: 11px;
  color: #94a3b8;
  text-align: center;
  padding: 24px 0;
}
.info-footnote-text {
  font-size: 10px;
  color: #94a3b8;
  line-height: 1.5;
  margin-top: 8px;
}
.audit-timeline {
  padding-left: 10px;
  border-left: 2px solid #e2e8f0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.audit-timeline-item {
  position: relative;
}
.audit-dot {
  position: absolute;
  left: -15px;
  top: 3px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #2563eb;
}
.audit-time {
  font-size: 9.5px;
  color: #94a3b8;
  display: block;
}
.audit-desc {
  font-weight: 600;
  color: #0f172a;
  font-size: 11px;
}

/* 状态提示 */
.relations-error {
  padding: 12px 20px;
  color: #c14531;
  background: #fff3ee;
  font-size: 12px;
}
.relations-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 400px;
  color: #64748b;
  font-size: 13px;
}
</style>
