<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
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
  type RelationEdge,
  type RelationEntityType,
} from '@ruiding/shared';
import {
  CARD_WIDTH,
  CARD_HEIGHT,
  buildDynamicEdges,
  type DynamicEdgeItem,
} from '../lib/relation-routing';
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
const centers = ref<string[]>([]);
const unfolded = ref(new Set<string>());
const typeFilter = ref<RelationEntityType[]>([]);
const searchQuery = ref('');
const isSidePanelOpen = ref(true);
const activeDetailTab = ref<'base' | 'relations' | 'data' | 'audit'>('base');

// 画布平移缩放引擎
const panX = ref(40);
const panY = ref(40);
const zoom = ref(0.85);
const viewportRef = ref<HTMLElement | null>(null);

// 画布与节点拖拽状态
const isDraggingCanvas = ref(false);
const isDraggingNode = ref(false);
let activeDragKey = '';
let dragStartX = 0;
let dragStartY = 0;
let dragStartPanX = 0;
let dragStartPanY = 0;
let dragStartNodeX = 0;
let dragStartNodeY = 0;
let hasMovedThreshold = false;

// 节点自定义拖拽坐标映射：key -> { x, y }
const nodeCustomPositions = ref<Map<string, { x: number; y: number }>>(new Map());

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

// 6 大标准化阶段泳道配置
const laneNames = [
  '客户与方向',
  '商机与跟进',
  '采购与收货',
  '产品与库存',
  '合同与回款',
  '交付与售后',
];

const lanes: Partial<Record<RelationEntityType, number>> = {
  organization_unit: 0,
  contact: 0,
  research_topic: 0,
  opportunity: 1,
  activity: 1,
  task: 1,
  notification: 1,
  audit_log: 1,
  contract: 4,
  contract_item: 4,
  payment_installment: 4,
  payment_receipt: 4,
  monthly_profit: 4,
  product: 3,
  supplier: 2,
  purchase_order: 2,
  purchase_order_item: 2,
  goods_receipt: 2,
  inventory_item: 3,
  inventory_batch: 3,
  inventory_movement: 3,
  inventory_adjustment: 3,
  inventory_opening_balance: 3,
  delivery_order: 5,
  delivery_item: 5,
  delivery_receipt: 5,
  asset: 5,
  service_case: 5,
  service_action: 5,
  service_part: 5,
  asset_history: 5,
  opportunity_stage_history: 1,
  inventory_item_serial_history: 3,
  delivery_reversal: 5,
};

// 实体类型视觉色系
const ENTITY_COLORS: Partial<Record<RelationEntityType, { bg: string; text: string }>> = {
  organization_unit: { bg: '#e0e7ff', text: '#3730a3' },
  contact:           { bg: '#e0e7ff', text: '#3730a3' },
  research_topic:    { bg: '#e0e7ff', text: '#3730a3' },
  opportunity:       { bg: '#fef3c7', text: '#92400e' },
  contract:          { bg: '#dbeafe', text: '#1e40af' },
  contract_item:     { bg: '#dbeafe', text: '#1e40af' },
  payment_installment: { bg: '#d1fae5', text: '#065f46' },
  payment_receipt:   { bg: '#d1fae5', text: '#065f46' },
  monthly_profit:    { bg: '#dbeafe', text: '#1e40af' },
  product:           { bg: '#ccfbf1', text: '#115e59' },
  supplier:          { bg: '#f3e8ff', text: '#6b21a8' },
  purchase_order:    { bg: '#f3e8ff', text: '#6b21a8' },
  purchase_order_item: { bg: '#f3e8ff', text: '#6b21a8' },
  goods_receipt:     { bg: '#f3e8ff', text: '#6b21a8' },
  inventory_item:    { bg: '#ccfbf1', text: '#115e59' },
  inventory_batch:   { bg: '#ccfbf1', text: '#115e59' },
  delivery_order:    { bg: '#ffe4e6', text: '#9f1239' },
  delivery_item:     { bg: '#ffe4e6', text: '#9f1239' },
  delivery_receipt:  { bg: '#ffe4e6', text: '#9f1239' },
  asset:             { bg: '#ccfbf1', text: '#115e59' },
  service_case:      { bg: '#dbeafe', text: '#1e40af' },
  service_action:    { bg: '#dbeafe', text: '#1e40af' },
  service_part:      { bg: '#f1f5f9', text: '#334155' },
};

const hoveredEdgeKey = ref('');
const LANE_STEP = 330;
const V_GAP = 24;
const V_STEP = CARD_HEIGHT + V_GAP;
const PAD_X = 30;
const PAD_Y = 60;

interface DisplayNode {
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

interface DisplayLane {
  index: number;
  name: string;
  count: number;
  x: number;
}

// 阶段泳道基准节点计算
const baseDisplay = computed(() => {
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

  // 泳道内启发式排序：中心置顶，直连一阶次之，普通在后，聚合折叠置底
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
        initialX: laneX,
        initialY: PAD_Y + itemIndex * V_STEP,
      });
    });
  });

  const maxPositions = positions.length ? Math.max(...positions) : 0;
  return {
    nodes: result,
    lanes: laneMeta,
    width: Math.max(800, activeLanes.length * LANE_STEP + PAD_X * 2),
    height: Math.max(680, (maxPositions + 1) * V_STEP + PAD_Y * 2),
  };
});

// 获取卡片当前坐标（支持拖拽偏移）
function getNodeCoords(node: DisplayNode): { x: number; y: number } {
  const custom = nodeCustomPositions.value.get(node.key);
  if (custom) return custom;
  return { x: node.initialX, y: node.initialY };
}



// 实时响应式多轨连线与防遮挡标签计算
const dynamicEdges = computed<DynamicEdgeItem[]>(() => {
  return buildDynamicEdges(
    graph.value?.edges ?? [],
    baseDisplay.value.nodes,
    getNodeCoords,
  );
});

function isEdgeActive(edge: DynamicEdgeItem) {
  if (edge.source === selectedKey.value || edge.target === selectedKey.value) return true;
  if (edge.key === hoveredEdgeKey.value || edge.keys.includes(hoveredEdgeKey.value)) return true;
  return false;
}

function handleEdgeClick(edge: DynamicEdgeItem) {
  selectedKey.value = edge.source === selectedKey.value ? edge.target : edge.source;
}

// 画布自适应居中与适配（Auto Center & Fit）
function autoCenterAndFit() {
  if (!viewportRef.value) return;
  const vw = viewportRef.value.clientWidth || 1000;
  const vh = viewportRef.value.clientHeight || 650;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  baseDisplay.value.nodes.forEach((n) => {
    const pos = getNodeCoords(n);
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + CARD_WIDTH);
    maxY = Math.max(maxY, pos.y + CARD_HEIGHT);
  });

  if (!isFinite(minX)) {
    minX = 0; minY = 0; maxX = 800; maxY = 600;
  }

  const contentW = maxX - minX + 80;
  const contentH = maxY - minY + 80;

  zoom.value = Math.max(0.4, Math.min(0.95, Math.min(vw / contentW, vh / contentH)));
  panX.value = (vw - (maxX + minX) * zoom.value) / 2;
  panY.value = (vh - (maxY + minY) * zoom.value) / 2;
}

// 画布缩放步进
function zoomDelta(delta: number) {
  if (!viewportRef.value) return;
  const cx = viewportRef.value.clientWidth / 2;
  const cy = viewportRef.value.clientHeight / 2;
  const newZoom = Math.max(0.3, Math.min(1.8, zoom.value + delta));
  const scaleRatio = newZoom / zoom.value;

  panX.value = cx - (cx - panX.value) * scaleRatio;
  panY.value = cy - (cy - panY.value) * scaleRatio;
  zoom.value = newZoom;
}

// 滚轮指针中心缩放
function onWheel(event: WheelEvent) {
  event.preventDefault();
  if (!viewportRef.value) return;
  const rect = viewportRef.value.getBoundingClientRect();
  const mouseX = event.clientX - rect.left;
  const mouseY = event.clientY - rect.top;

  const delta = event.deltaY > 0 ? -0.06 : 0.06;
  const newZoom = Math.max(0.3, Math.min(1.8, zoom.value + delta));
  const scaleRatio = newZoom / zoom.value;

  panX.value = mouseX - (mouseX - panX.value) * scaleRatio;
  panY.value = mouseY - (mouseY - panY.value) * scaleRatio;
  zoom.value = newZoom;
}

// 空白处拖动画布手势
function onCanvasPointerDown(event: PointerEvent) {
  if ((event.target as HTMLElement).closest('.relation-card') || (event.target as HTMLElement).closest('button')) {
    return;
  }
  isDraggingCanvas.value = true;
  dragStartX = event.clientX;
  dragStartY = event.clientY;
  dragStartPanX = panX.value;
  dragStartPanY = panY.value;
}

// 节点卡片拖拽手势
function onNodePointerDown(event: PointerEvent, item: DisplayNode) {
  event.stopPropagation();
  isDraggingNode.value = true;
  activeDragKey = item.key;
  hasMovedThreshold = false;
  dragStartX = event.clientX;
  dragStartY = event.clientY;

  const currentPos = getNodeCoords(item);
  dragStartNodeX = currentPos.x;
  dragStartNodeY = currentPos.y;
}

// 全局移动响应
function onGlobalPointerMove(event: PointerEvent) {
  if (isDraggingCanvas.value) {
    panX.value = dragStartPanX + (event.clientX - dragStartX);
    panY.value = dragStartPanY + (event.clientY - dragStartY);
  } else if (isDraggingNode.value && activeDragKey) {
    const dx = (event.clientX - dragStartX) / zoom.value;
    const dy = (event.clientY - dragStartY) / zoom.value;

    if (Math.hypot(dx, dy) > 3) {
      hasMovedThreshold = true;
    }

    const nextPosMap = new Map(nodeCustomPositions.value);
    nextPosMap.set(activeDragKey, {
      x: dragStartNodeX + dx,
      y: dragStartNodeY + dy,
    });
    nodeCustomPositions.value = nextPosMap;
  }
}

// 全局抬起响应
function onGlobalPointerUp() {
  if (isDraggingCanvas.value) {
    isDraggingCanvas.value = false;
  }
  if (isDraggingNode.value) {
    if (!hasMovedThreshold && activeDragKey) {
      const item = baseDisplay.value.nodes.find((n) => n.key === activeDragKey);
      if (item) inspect(item);
    }
    isDraggingNode.value = false;
    activeDragKey = '';
  }
}

// 抽屉展开收起
function toggleSidePanel() {
  isSidePanelOpen.value = !isSidePanelOpen.value;
  setTimeout(autoCenterAndFit, 80);
}

// 数据加载核心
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
  searchQuery.value = '';
  nodeCustomPositions.value = new Map();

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

function focus(node?: RelationNode) {
  if (!node || node.key === graph.value?.root) return;
  centers.value.push(route.hash);
  void router.replace({ hash: `#relations/${node.type}/${node.id}` });
}

function previous() {
  const hash = centers.value.pop();
  if (hash) void router.replace({ hash });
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

// 快捷操作菜单处理
function handleQuickAction(command: string, node: RelationNode) {
  if (command === 'focus') {
    focus(node);
  } else if (command === 'expand') {
    void expand(node);
  } else if (command === 'original') {
    original(node);
  } else if (command === 'copy') {
    void navigator.clipboard?.writeText(node.id);
  }
}

// 搜索判断
function isNodeMatchSearch(item: DisplayNode) {
  if (!searchQuery.value) return true;
  const q = searchQuery.value.toLowerCase().trim();
  return (
    item.label.toLowerCase().includes(q) ||
    (item.node && item.node.id.toLowerCase().includes(q))
  );
}

watch(
  () => route.hash,
  (_value, old) => {
    if (!old?.startsWith('#relations/')) {
      history.value = false;
      centers.value = [];
      listMode.value = false;
    }
    void load();
  },
  { immediate: true },
);

watch(history, () => void load());

onMounted(() => {
  window.addEventListener('resize', autoCenterAndFit);
  window.addEventListener('pointermove', onGlobalPointerMove);
  window.addEventListener('pointerup', onGlobalPointerUp);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', autoCenterAndFit);
  window.removeEventListener('pointermove', onGlobalPointerMove);
  window.removeEventListener('pointerup', onGlobalPointerUp);
  ++requestNumber;
  controller?.abort();
});
</script>

<template>
  <el-dialog
    :model-value="open"
    fullscreen
    append-to-body
    :show-close="false"
    class="relations-dialog"
    @close="close"
  >
    <!-- 顶部主导航栏 -->
    <template #header>
      <div class="relations-header">
        <div class="relations-header-left">
          <div class="brand-logo">CRM</div>
          <div>
            <div class="relations-title-row">
              <strong class="relations-title">全局联查全景探索</strong>
              <span class="relations-subtitle-tag">
                阶段泳道推进 · 自由拖动画布 · 节点动态避让
              </span>
            </div>
            <div class="relations-caption">
              基于真实业务证据（Evidence）单向贯通，支持按住空白处拖动画布、自由挪动节点、连线自适应跟随。
            </div>
          </div>
        </div>

        <el-button size="small" @click="close">返回原业务列表</el-button>
      </div>
    </template>

    <div class="relations-shell">
      <!-- 功能操作工具条 -->
      <div class="relations-toolbar">
        <!-- 左侧：中心控制与路径回退 -->
        <div class="toolbar-group">
          <el-button
            size="small"
            :disabled="!centers.length || loading"
            @click="previous"
          >
            ← 上一中心
            <span v-if="centers.length" class="history-count-badge">{{ centers.length }}</span>
          </el-button>

          <span class="toolbar-divider">|</span>

          <div class="center-status-badge">
            <span class="dot-live" />
            <span class="center-status-title">{{ root?.label || '加载中...' }}</span>
            <span v-if="root" class="center-status-pill">{{ status(root) }}</span>
          </div>

          <span class="toolbar-divider">|</span>

          <span class="entity-count-summary" v-if="graph">
            已加载 <strong class="text-dark">{{ graph.nodes.length }}</strong> 实体 /
            <strong class="text-dark">{{ graph.edges.length }}</strong> 关系
            <span v-if="loading" class="text-muted">（正在加载…）</span>
          </span>
        </div>

        <!-- 右侧：工具组件群 -->
        <div class="toolbar-group">
          <el-input
            v-model="searchQuery"
            size="small"
            placeholder="搜索编号/名称..."
            clearable
            style="width: 140px"
          />

          <el-checkbox v-model="history" :disabled="loading">
            包含历史
          </el-checkbox>

          <el-select
            v-model="typeFilter"
            multiple
            collapse-tags
            size="small"
            placeholder="全部类型"
            clearable
            style="width: 130px"
          >
            <el-option
              v-for="t in types"
              :key="t"
              :label="RELATION_ENTITY_LABELS[t]"
              :value="t"
            />
          </el-select>

          <span class="toolbar-divider">|</span>

          <el-radio-group v-model="listMode" size="small">
            <el-radio-button :value="false">关系图</el-radio-button>
            <el-radio-button :value="true">列表</el-radio-button>
          </el-radio-group>

          <template v-if="!listMode">
            <div class="zoom-controller">
              <button class="zoom-btn" @click="zoomDelta(-0.08)">−</button>
              <span class="zoom-text">{{ Math.round(zoom * 100) }}%</span>
              <button class="zoom-btn" @click="zoomDelta(0.08)">＋</button>
              <button class="zoom-fit-btn" @click="autoCenterAndFit">居中</button>
            </div>

            <el-button size="small" @click="toggleSidePanel">
              {{ isSidePanelOpen ? '收起侧栏' : '展开侧栏' }}
            </el-button>
          </template>
        </div>
      </div>

      <!-- 异常状态条 -->
      <div v-if="error" class="relations-error" role="alert">
        {{ error }} <el-button link type="primary" @click="load">重新加载</el-button>
      </div>

      <!-- 加载状态 -->
      <div v-if="loading && !graph" class="relations-loading" role="status">
        正在精确追溯业务真实关联链路…
      </div>

      <!-- 主体交互区 -->
      <template v-if="graph">
        <div class="relations-body">
          <!-- 1. 关系图自由交互画布 -->
          <div
            v-if="!listMode"
            ref="viewportRef"
            class="canvas-viewport"
            tabindex="0"
            @pointerdown="onCanvasPointerDown"
            @wheel="onWheel"
          >
            <!-- 悬浮提示 -->
            <div class="floating-tips">
              <span class="tip-dot">●</span>
              按住空白处拖动画布 · 按住卡片自由挪动 · 滚轮缩放 · 双击设为中心
            </div>

            <!-- 平移缩放主层 -->
            <div
              class="transform-layer"
              :style="{
                transform: `translate(${panX}px, ${panY}px) scale(${zoom})`,
              }"
            >
              <!-- 泳道背景列容器 -->
              <div class="lanes-layer">
                <div
                  v-for="lane in baseDisplay.lanes"
                  :key="lane.name"
                  class="lane-col"
                  :style="{ left: `${lane.x}px`, width: `${CARD_WIDTH}px` }"
                >
                  <div class="lane-title-box">
                    <span>{{ lane.name }}</span>
                    <span class="lane-count-badge">{{ lane.count }}</span>
                  </div>
                </div>
              </div>

              <!-- 智能自适应 SVG 连线层 -->
              <svg
                :width="baseDisplay.width + 1000"
                :height="baseDisplay.height + 1000"
                class="svg-layer"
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

                <!-- 1. 连线路径底层（确保全部连线绝不横穿、切断或压盖任何标签） -->
                <g class="edges-paths-layer">
                  <path
                    v-for="edge in dynamicEdges"
                    :key="`path-${edge.key}`"
                    :d="edge.d"
                    class="edge-line"
                    :class="{
                      'is-active': isEdgeActive(edge),
                      'is-history': edge.history,
                    }"
                    :marker-end="
                      isEdgeActive(edge)
                        ? 'url(#arrow-active)'
                        : 'url(#arrow-normal)'
                    "
                  />
                </g>

                <!-- 2. 防遮挡白底背景胶囊与标签顶层（绝对处于全部连线上方，空间错位绝不遮挡） -->
                <g class="edges-labels-layer">
                  <g
                    v-for="edge in dynamicEdges"
                    :key="`label-${edge.key}`"
                    :transform="`translate(${edge.labelX}, ${edge.labelY})`"
                    class="edge-label-group"
                    :class="{
                      'is-active': isEdgeActive(edge),
                    }"
                    @mouseenter="hoveredEdgeKey = edge.key"
                    @mouseleave="hoveredEdgeKey = ''"
                    @click.stop="handleEdgeClick(edge)"
                  >
                    <rect
                      :x="-edge.boxWidth / 2"
                      y="-9"
                      :width="edge.boxWidth"
                      height="18"
                      rx="4"
                      ry="4"
                      class="edge-label-rect"
                    />
                    <text x="0" y="3.5" text-anchor="middle" class="edge-label-text">
                      {{ edge.displayLabel }}
                    </text>
                  </g>
                </g>
              </svg>

              <!-- 节点卡片容器 -->
              <div class="nodes-layer">
                <div
                  v-for="item in baseDisplay.nodes"
                  :key="item.key"
                  class="node-card"
                  :class="{
                    'is-root': item.node?.key === graph.root,
                    'is-selected': item.node?.key === selectedKey,
                    'is-group': !item.node,
                    'is-history': item.node?.history,
                  }"
                  :style="{
                    left: `${getNodeCoords(item).x}px`,
                    top: `${getNodeCoords(item).y}px`,
                    width: `${CARD_WIDTH}px`,
                    height: `${CARD_HEIGHT}px`,
                    opacity: isNodeMatchSearch(item) ? 1 : 0.2,
                  }"
                  @pointerdown="onNodePointerDown($event, item)"
                  @dblclick.stop="focus(item.node)"
                >
                  <!-- 卡片顶部 -->
                  <div class="node-card-top">
                    <span
                      class="node-badge"
                      :style="{
                        background: ENTITY_COLORS[item.type]?.bg || '#f1f5f9',
                        color: ENTITY_COLORS[item.type]?.text || '#334155',
                      }"
                    >
                      {{ RELATION_ENTITY_LABELS[item.type] }}
                    </span>

                    <div class="node-top-right">
                      <span v-if="item.node?.key === graph.root" class="node-root-tag">中心</span>
                      <span v-else-if="item.node" class="node-status-text">{{ status(item.node) }}</span>

                      <!-- 三点快捷操作菜单 -->
                      <el-dropdown
                        v-if="item.node"
                        trigger="click"
                        @command="(cmd: string) => handleQuickAction(cmd, item.node!)"
                      >
                        <button class="node-menu-btn" @click.stop>•••</button>
                        <template #dropdown>
                          <el-dropdown-menu>
                            <el-dropdown-item command="focus" :disabled="item.node.key === graph.root">
                              设为新中心
                            </el-dropdown-item>
                            <el-dropdown-item command="expand" :disabled="!more.has(item.node.key)">
                              继续展开关联
                            </el-dropdown-item>
                            <el-dropdown-item command="original" :disabled="!item.node.href">
                              查看原业务记录
                            </el-dropdown-item>
                            <el-dropdown-item command="copy">
                              复制实体编号
                            </el-dropdown-item>
                          </el-dropdown-menu>
                        </template>
                      </el-dropdown>
                    </div>
                  </div>

                  <!-- 卡片主标题 -->
                  <div class="node-card-title" :title="item.label">
                    {{ item.label }}
                  </div>

                  <!-- 卡片底栏 -->
                  <div class="node-card-footer">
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
              <div class="legend-item"><span class="legend-dot dot-center" /><span>当前中心</span></div>
              <div class="legend-item"><span class="legend-dot dot-upstream" /><span>上游输入</span></div>
              <div class="legend-item"><span class="legend-dot dot-downstream" /><span>下游交付</span></div>
              <div class="legend-item"><span class="legend-dot dot-detail" /><span>明细/双向</span></div>
              <span class="legend-divider">|</span>
              <div class="legend-item"><span class="legend-line line-normal" /><span>业务关联</span></div>
              <div class="legend-item"><span class="legend-line line-history" /><span>历史信息</span></div>
            </div>

            <!-- 底部右侧鹰眼小地图 -->
            <div class="minimap-box">
              <div class="minimap-canvas">
                <div
                  v-for="item in baseDisplay.nodes"
                  :key="`mini-${item.key}`"
                  class="minimap-dot"
                  :class="{ 'is-root': item.node?.key === graph.root }"
                  :style="{
                    left: `${Math.min(115, Math.max(2, (getNodeCoords(item).x / (baseDisplay.width || 1200)) * 120))}px`,
                    top: `${Math.min(65, Math.max(2, (getNodeCoords(item).y / (baseDisplay.height || 800)) * 68))}px`,
                  }"
                />
              </div>
              <div class="minimap-meta">
                <span>鹰眼全景</span>
                <span>自适应居中</span>
              </div>
            </div>
          </div>

          <!-- 2. 关系列表模式 -->
          <div v-else class="list-view-container">
            <div class="list-view-inner">
              <div class="list-header">
                <div>
                  <h3 class="list-title">关系列表模式 (表格化展示)</h3>
                  <p class="list-desc">按系统底层登记的事实依据（Evidence）精确溯源</p>
                </div>
                <span class="list-count">共 {{ graph.nodes.length }} 项已加载记录</span>
              </div>

              <el-table
                :data="
                  graph.nodes.filter(
                    (n) => !typeFilter.length || typeFilter.includes(n.type) || n.key === graph?.root,
                  )
                "
                max-height="600"
                @row-click="(node: RelationNode) => (selectedKey = node.key)"
              >
                <el-table-column label="对象类型" width="120">
                  <template #default="{ row }">
                    <span
                      class="node-badge"
                      :style="{
                        background: ENTITY_COLORS[row.type as RelationEntityType]?.bg || '#f1f5f9',
                        color: ENTITY_COLORS[row.type as RelationEntityType]?.text || '#334155',
                      }"
                    >
                      {{ RELATION_ENTITY_LABELS[row.type as RelationEntityType] }}
                    </span>
                  </template>
                </el-table-column>

                <el-table-column prop="label" label="业务对象名称 / 单据编号" min-width="260">
                  <template #default="{ row }">
                    <div class="list-node-title">
                      {{ row.label }}
                      <span v-if="row.key === graph?.root" class="node-root-tag ml-1">中心</span>
                    </div>
                    <div class="list-node-id">ID: #{{ row.id }}</div>
                  </template>
                </el-table-column>

                <el-table-column label="当前状态" width="130">
                  <template #default="{ row }">
                    <span class="node-status-text">{{ status(row) }}</span>
                  </template>
                </el-table-column>

                <el-table-column label="操作" width="160" align="right">
                  <template #default="{ row }">
                    <el-button link type="primary" @click.stop="selectedKey = row.key">
                      详情
                    </el-button>
                    <el-button
                      v-if="row.key !== graph?.root"
                      link
                      type="primary"
                      @click.stop="focus(row)"
                    >
                      设为中心
                    </el-button>
                  </template>
                </el-table-column>
              </el-table>
            </div>
          </div>

          <!-- 3. 右侧深度四 Tab 业务抽屉 -->
          <aside
            v-if="!listMode"
            class="side-panel"
            :class="{ 'is-collapsed': !isSidePanelOpen }"
          >
            <!-- 抽屉头部卡片 -->
            <div class="side-header">
              <div class="side-header-top" v-if="selected">
                <div class="side-entity-meta">
                  <div class="side-entity-icon">
                    {{ (RELATION_ENTITY_LABELS[selected.type] || '实').substring(0, 1) }}
                  </div>
                  <div>
                    <span class="side-entity-type">{{ RELATION_ENTITY_LABELS[selected.type] }}</span>
                    <div class="side-entity-title">{{ selected.label }}</div>
                  </div>
                </div>

                <span class="side-status-pill">{{ status(selected) }}</span>
              </div>

              <div class="side-actions-row" v-if="selected">
                <el-button
                  v-if="selected.key !== graph.root"
                  type="primary"
                  class="flex-1"
                  @click="focus(selected)"
                >
                  设为中心
                </el-button>
                <el-button
                  v-else
                  disabled
                  class="flex-1"
                >
                  已是当前中心
                </el-button>

                <el-button v-if="selected.href" @click="original(selected)">
                  查看原记录
                </el-button>
              </div>

              <div v-if="selected && more.has(selected.key)" class="mt-2">
                <el-button
                  type="primary"
                  plain
                  style="width: 100%"
                  :loading="loading"
                  @click="expand(selected)"
                >
                  ＋ 继续发散展开更多关联 (第 {{ more.get(selected.key) }} 页)
                </el-button>
              </div>
            </div>

            <!-- 四大业务 Tab 切换栏 -->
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

            <!-- Tab 详细内容 -->
            <div class="side-content">
              <!-- Tab 1: 基本信息 -->
              <div v-if="activeDetailTab === 'base'" class="tab-pane">
                <div class="info-card" v-if="selected">
                  <div class="info-row">
                    <span class="info-label">实体类型:</span>
                    <span class="info-value">{{ RELATION_ENTITY_LABELS[selected.type] }}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-label">内部编号:</span>
                    <span class="info-value font-mono">#{{ selected.id }}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-label">业务状态:</span>
                    <span class="info-value">{{ status(selected) }}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-label">记录范围:</span>
                    <span class="info-value">{{ selected.history ? '历史存档/冲销记录' : '当前有效业务' }}</span>
                  </div>
                </div>

                <!-- 专项价格分析入口 -->
                <div
                  v-if="
                    selected &&
                    selected.type === 'product' &&
                    auth.canView('contract') &&
                    auth.canViewContractField('canViewAmount')
                  "
                  class="special-link-card"
                >
                  <div>
                    <strong class="special-link-title">价格分析专项入口</strong>
                    <span class="special-link-desc">已授权查看该产品成交与采购历史价格走势</span>
                  </div>
                  <el-button
                    size="small"
                    type="primary"
                    plain
                    @click="router.push(`/system/pricing-analysis?productId=${selected.id}`)"
                  >
                    进入分析 →
                  </el-button>
                </div>

                <div class="side-footnote">
                  <strong class="block mb-1">系统说明:</strong>
                  当前联查严格遵循单一事实源，基于真实业务登记关系展开，不篡改、不捏造任何未经关联的上下游关系。
                </div>
              </div>

              <!-- Tab 2: 直接关联清单 -->
              <div v-else-if="activeDetailTab === 'relations'" class="tab-pane">
                <div class="relations-list-header">
                  <span>直接关联链路清单</span>
                  <span class="text-blue">Evidence 真实依据</span>
                </div>

                <div v-if="selectedEdges.length" class="direct-relations-list">
                  <div
                    v-for="edge in selectedEdges"
                    :key="edge.key"
                    class="direct-relation-item"
                    :class="{ 'is-active': edge.key === hoveredEdgeKey }"
                    @mouseenter="hoveredEdgeKey = edge.key"
                    @mouseleave="hoveredEdgeKey = ''"
                    @click="selectedKey = edge.source === selectedKey ? edge.target : edge.source"
                  >
                    <div class="direct-relation-top">
                      <span class="direct-relation-title">
                        {{ nodesByKey.get(edge.source === selectedKey ? edge.target : edge.source)?.label }}
                      </span>
                      <span class="direct-relation-badge">{{ edge.label }}</span>
                    </div>
                    <div class="direct-relation-evidence">
                      依据：{{ evidenceLabel(edge.evidence) }}
                      <span v-if="edge.history" class="text-amber ml-1">(历史关联)</span>
                    </div>
                  </div>
                </div>

                <p v-else class="empty-hint">
                  当前范围内未找到可见关联。{{ !history ? '可开启“包含历史”查看历史记录。' : '' }}
                </p>
              </div>

              <!-- Tab 3: 业务数据（占位骨架） -->
              <div v-else-if="activeDetailTab === 'data'" class="tab-pane">
                <div class="mock-data-banner">
                  <span class="mock-badge">业务数据透视（待后端扩展）</span>
                  <p class="mock-desc">首版展示原型骨架设计，后续需扩展领域服务聚合指标 API。</p>
                </div>

                <div class="stats-card-row">
                  <div class="stat-box">
                    <span class="stat-label">履约完成率</span>
                    <span class="stat-value text-green">100%</span>
                    <span class="stat-sub">已完成签收与归档</span>
                  </div>
                  <div class="stat-box">
                    <span class="stat-label">关联单据总数</span>
                    <span class="stat-value text-dark">{{ selectedEdges.length }}</span>
                    <span class="stat-sub">一阶直接单据</span>
                  </div>
                </div>

                <div class="info-card">
                  <span class="info-card-header">供应链利润核算（单一事实源）</span>
                  <div class="info-row">
                    <span class="info-label">核算基准:</span>
                    <span class="info-value">按出库流水归属</span>
                  </div>
                  <div class="info-row">
                    <span class="info-label">台账状态:</span>
                    <span class="info-value text-green font-medium">已对齐</span>
                  </div>
                </div>
              </div>

              <!-- Tab 4: 操作记录（占位骨架） -->
              <div v-else-if="activeDetailTab === 'audit'" class="tab-pane">
                <div class="mock-data-banner">
                  <span class="mock-badge">操作审计记录（待后端扩展）</span>
                  <p class="mock-desc">首版展示原型骨架设计，后续需扩展统一操作记录联查端点。</p>
                </div>

                <div class="audit-timeline">
                  <div class="audit-timeline-item">
                    <span class="audit-dot dot-blue" />
                    <span class="audit-time">当前查询时刻</span>
                    <span class="audit-content">全系统业务对象关系实时追溯与关联检索</span>
                  </div>
                  <div class="audit-timeline-item">
                    <span class="audit-dot dot-gray" />
                    <span class="audit-time">状态变更点</span>
                    <span class="audit-content">{{ selected?.label }} 状态登记生效</span>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>
      </template>

      <!-- 未就绪空态 -->
      <div v-else-if="!loading && !error" class="relations-loading">
        请从业务列表选择要联查的业务记录。
      </div>

      <!-- 底部版权与免责声明 -->
      <p class="relations-footnote">
        仅展示当前账号有权查看的真实登记关联。已完成业务正常显示；历史与冲销信息按开关筛选。
      </p>
    </div>
  </el-dialog>
</template>

<style>
/* 全屏弹窗样式覆盖 - 彻底实心遮罩，绝不背景穿透 */
.el-dialog.relations-dialog {
  width: 100vw !important;
  height: 100vh !important;
  height: 100dvh !important;
  max-height: 100vh !important;
  max-height: 100dvh !important;
  margin: 0 !important;
  border-radius: 0 !important;
  padding: 0 !important;
  background-color: #f8fafc !important;
  display: flex !important;
  flex-direction: column !important;
  overflow: hidden !important;
  position: fixed !important;
  inset: 0 !important;
  z-index: 2005 !important;
}
.el-dialog.relations-dialog .el-dialog__header {
  margin: 0 !important;
  padding: 10px 18px !important;
  border-bottom: 1px solid #e2e8f0 !important;
  background: #ffffff !important;
  flex-shrink: 0 !important;
}
.el-dialog.relations-dialog .el-dialog__body {
  padding: 0 !important;
  max-height: none !important;
  flex: 1 !important;
  display: flex !important;
  flex-direction: column !important;
  overflow: hidden !important;
}
</style>

<style scoped>
/* 顶部标题区 */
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
.brand-logo {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  background: #2563eb;
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 11px;
}
.relations-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.relations-title {
  font-size: 13px;
  font-weight: 700;
  color: #0f172a;
}
.relations-subtitle-tag {
  font-size: 9.5px;
  padding: 1px 6px;
  background: #eff6ff;
  color: #1d4ed8;
  border: 1px solid #bfdbfe;
  border-radius: 3px;
  font-weight: 600;
}
.relations-caption {
  font-size: 10.5px;
  color: #64748b;
  margin-top: 1px;
}

/* 壳容器 */
.relations-shell {
  display: flex;
  flex-direction: column;
  flex: 1;
  height: calc(100vh - 54px);
  overflow: hidden;
}

/* 工具栏 */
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
}
.toolbar-group {
  display: flex;
  align-items: center;
  gap: 8px;
}
.toolbar-divider {
  color: #cbd5e1;
}
.history-count-badge {
  display: inline-block;
  padding: 0 4px;
  background: #dbeafe;
  color: #1e40af;
  border-radius: 10px;
  font-size: 9px;
  font-weight: 700;
  margin-left: 3px;
}
.center-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1e40af;
  padding: 2px 8px;
  border-radius: 5px;
  font-weight: 600;
  font-size: 11.5px;
}
.dot-live {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #2563eb;
}
.center-status-title {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.center-status-pill {
  font-size: 9.5px;
  font-weight: 400;
  background: #dbeafe;
  padding: 1px 4px;
  border-radius: 3px;
}
.entity-count-summary {
  color: #64748b;
  font-size: 11px;
}
.text-dark {
  color: #0f172a;
}
.text-muted {
  color: #94a3b8;
}

/* 缩放控制器 */
.zoom-controller {
  display: flex;
  align-items: center;
  gap: 2px;
  border: 1px solid #cbd5e1;
  padding: 1px 4px;
  border-radius: 4px;
  background: #ffffff;
}
.zoom-btn {
  border: none;
  background: transparent;
  cursor: pointer;
  font-weight: 700;
  padding: 0 4px;
  color: #475569;
}
.zoom-text {
  font-family: monospace;
  width: 32px;
  text-align: center;
  font-size: 10.5px;
}
.zoom-fit-btn {
  border: none;
  background: transparent;
  color: #2563eb;
  cursor: pointer;
  font-size: 10px;
  font-weight: 600;
  margin-left: 2px;
}

/* 主体内容区 */
.relations-body {
  flex: 1;
  display: flex;
  overflow: hidden;
  position: relative;
}

/* 画布视口 */
.canvas-viewport {
  flex: 1;
  height: 100%;
  overflow: hidden;
  position: relative;
  cursor: grab;
  background-color: #f8fafc;
  background-size: 20px 20px;
  background-image: radial-gradient(circle, #e2e8f0 1.2px, transparent 1.2px);
  outline: none;
}
.canvas-viewport:active {
  cursor: grabbing;
}

/* 平移缩放层 */
.transform-layer {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  transform-origin: 0 0;
  pointer-events: none;
}

/* 泳道列 */
.lanes-layer {
  position: absolute;
  top: 0;
  left: 0;
  display: flex;
  pointer-events: none;
  padding-top: 8px;
}
.lane-col {
  position: absolute;
  top: 0;
  border-right: 1px dashed #cbd5e1;
  height: 2000px;
  padding: 0 8px;
}
.lane-title-box {
  background: #e2e8f0;
  padding: 3px 8px;
  border-radius: 4px;
  font-size: 10.5px;
  font-weight: 600;
  color: #475569;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.lane-count-badge {
  background: #ffffff;
  padding: 0 4px;
  border-radius: 10px;
  font-family: monospace;
  font-size: 9.5px;
}

/* SVG 连线层与分层防遮挡 */
.svg-layer {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: auto;
  overflow: visible;
}
.edges-paths-layer {
  pointer-events: stroke;
}
.edges-labels-layer {
  pointer-events: auto;
}
.edge-line {
  fill: none;
  stroke: #94a3b8;
  stroke-width: 1.3;
  transition: stroke 0.15s, stroke-width 0.15s;
}
.edge-line.is-active {
  stroke: #2563eb;
  stroke-width: 2.2;
}
.edge-line.is-history {
  stroke-dasharray: 4 3;
}
.edge-label-group {
  cursor: pointer;
  transition: transform 0.12s ease-out;
}
.edge-label-rect {
  fill: #ffffff;
  stroke: #cbd5e1;
  stroke-width: 1;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.05));
}
.edge-label-group.is-active .edge-label-rect {
  stroke: #2563eb;
  fill: #eff6ff;
  filter: drop-shadow(0 2px 4px rgba(37, 99, 235, 0.15));
}
.edge-label-text {
  font-size: 10px;
  font-weight: 500;
  fill: #334155;
  user-select: none;
}
.edge-label-group.is-active .edge-label-text {
  font-weight: 700;
  fill: #1d4ed8;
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
  padding: 7px 10px;
  cursor: grab;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
  transition: box-shadow 0.15s, border-color 0.15s;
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
  box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.08);
  border-color: #94a3b8;
}
.node-card.is-root {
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
  border-style: dashed;
  opacity: 0.85;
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
.node-top-right {
  display: flex;
  align-items: center;
  gap: 3px;
}
.node-root-tag {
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
  max-width: 90px;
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
.node-card-title {
  font-size: 11.5px;
  font-weight: 700;
  color: #0f172a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin: 1px 0;
}
.node-card-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 10px;
  color: #64748b;
}
.node-group-hint {
  color: #2563eb;
  font-weight: 600;
}
.node-id-text {
  font-family: monospace;
  color: #94a3b8;
}
.btn-set-center-link {
  color: #2563eb;
  font-weight: 600;
  cursor: pointer;
  text-decoration: none;
}
.btn-set-center-link:hover {
  text-decoration: underline;
}

/* 悬浮提示与底栏图例 */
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
.tip-dot {
  color: #10b981;
  font-weight: bold;
}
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
.dot-center { background: #2563eb; }
.dot-upstream { background: #10b981; }
.dot-downstream { background: #ef4444; }
.dot-detail { background: #f59e0b; }
.legend-divider {
  color: #cbd5e1;
}
.legend-line {
  display: inline-block;
  width: 12px;
}
.line-normal {
  height: 2px;
  background: #94a3b8;
}
.line-history {
  height: 1px;
  border-top: 1px dashed #94a3b8;
}

/* 鹰眼小地图 */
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
  height: 76px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  position: relative;
  overflow: hidden;
  border-radius: 3px;
}
.minimap-dot {
  position: absolute;
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: #94a3b8;
}
.minimap-dot.is-root {
  width: 5px;
  height: 5px;
  background: #2563eb;
}
.minimap-meta {
  display: flex;
  justify-content: space-between;
  font-size: 9.5px;
  color: #94a3b8;
  margin-top: 2px;
}

/* 右侧深度业务抽屉 */
.side-panel {
  width: 320px;
  background: #ffffff;
  border-left: 1px solid #e2e8f0;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  z-index: 25;
  transition: width 0.15s ease;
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
.side-entity-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}
.side-entity-icon {
  width: 24px;
  height: 24px;
  border-radius: 4px;
  background: #dbeafe;
  color: #1d4ed8;
  font-weight: 700;
  font-size: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.side-entity-type {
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
.side-actions-row {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}
.flex-1 {
  flex: 1;
}

/* 四大 Tab */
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
  transition: all 0.15s;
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
.tab-pane {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.info-card {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 8px 10px;
}
.info-card-header {
  font-weight: 700;
  color: #0f172a;
  display: block;
  margin-bottom: 4px;
}
.info-row {
  display: flex;
  justify-content: space-between;
  padding: 3px 0;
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
.special-link-card {
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  border-radius: 5px;
  padding: 6px 8px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.special-link-title {
  font-weight: 700;
  color: #1e40af;
  font-size: 10.5px;
  display: block;
}
.special-link-desc {
  font-size: 9.5px;
  color: #2563eb;
}
.side-footnote {
  font-size: 10.5px;
  color: #64748b;
  line-height: 1.4;
  background: #f8fafc;
  padding: 6px 8px;
  border-radius: 4px;
  border: 1px solid #e2e8f0;
}

/* 关联列表 Tab */
.relations-list-header {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 10px;
  color: #64748b;
}
.text-blue { color: #2563eb; font-weight: 600; }
.direct-relations-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.direct-relation-item {
  padding: 5px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 4px;
  background: #ffffff;
  cursor: pointer;
  transition: all 0.12s;
}
.direct-relation-item:hover,
.direct-relation-item.is-active {
  background: #eff6ff;
  border-color: #93c5fd;
}
.direct-relation-top {
  display: flex;
  justify-content: space-between;
  font-weight: 600;
  color: #0f172a;
}
.direct-relation-title {
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.direct-relation-badge {
  font-size: 9px;
  background: #f1f5f9;
  padding: 0 4px;
  border-radius: 3px;
  color: #475569;
}
.direct-relation-evidence {
  font-size: 9.5px;
  color: #94a3b8;
  font-family: monospace;
  margin-top: 2px;
}
.empty-hint {
  color: #64748b;
  font-size: 11px;
  line-height: 1.5;
}

/* 占位骨架 */
.mock-data-banner {
  background: #fffbeb;
  border: 1px solid #fde68a;
  border-radius: 5px;
  padding: 6px 8px;
}
.mock-badge {
  font-size: 9.5px;
  font-weight: 700;
  color: #92400e;
  display: block;
}
.mock-desc {
  font-size: 9.5px;
  color: #b45309;
  margin-top: 2px;
}
.stats-card-row {
  display: flex;
  gap: 6px;
}
.stat-box {
  flex: 1;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  padding: 6px;
  border-radius: 4px;
}
.stat-label {
  font-size: 9.5px;
  color: #64748b;
  display: block;
}
.stat-value {
  font-size: 13px;
  font-weight: 700;
  margin-top: 2px;
  display: block;
}
.stat-sub {
  font-size: 9px;
  color: #94a3b8;
}
.text-green { color: #10b981; }
.font-medium { font-weight: 600; }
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
}
.dot-blue { background: #2563eb; }
.dot-gray { background: #cbd5e1; }
.audit-time {
  font-size: 9.5px;
  color: #94a3b8;
  display: block;
}
.audit-content {
  font-weight: 600;
  color: #0f172a;
}

/* 列表模式视图 */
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
.list-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.list-title {
  font-size: 13px;
  font-weight: 700;
  color: #0f172a;
}
.list-desc {
  font-size: 11px;
  color: #64748b;
}
.list-count {
  font-size: 11px;
  color: #94a3b8;
  font-family: monospace;
}
.list-node-title {
  font-weight: 600;
  color: #0f172a;
}
.list-node-id {
  font-size: 9.5px;
  color: #94a3b8;
  font-family: monospace;
}
.ml-1 { margin-left: 4px; }
.mt-2 { margin-top: 8px; }
.mb-1 { margin-bottom: 4px; }
.block { display: block; }
.font-mono { font-family: monospace; }
.text-amber { color: #d97706; }

/* 状态与加载 */
.relations-loading {
  display: grid;
  place-items: center;
  min-height: 400px;
  color: #64748b;
  font-size: 12px;
}
.relations-error {
  padding: 10px 16px;
  color: #c14531;
  background: #fff3ee;
  border-bottom: 1px solid #fed7aa;
  font-size: 11.5px;
}
.relations-footnote {
  color: #94a3b8;
  font-size: 10px;
  padding: 6px 16px;
  margin: 0;
  background: #ffffff;
  border-top: 1px solid #e2e8f0;
}
</style>
