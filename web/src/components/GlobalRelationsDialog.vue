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
const zoom = ref(1);
const surface = ref<HTMLElement | null>(null);
const centers = ref<string[]>([]);
const unfolded = ref(new Set<string>());
const typeFilter = ref<RelationEntityType[]>([]);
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
const hoveredEdgeKey = ref('');
const CARD_WIDTH = 224;
const CARD_HEIGHT = 80;
const LANE_STEP = 360;
const V_GAP = 28;
const V_STEP = CARD_HEIGHT + V_GAP;
const PAD_X = 40;
const PAD_Y = 70;

interface DisplayNode {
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

interface DisplayEdge {
  key: string;
  source: string;
  target: string;
  label: string;
  evidence: string;
  history?: boolean;
  from: DisplayNode;
  to: DisplayNode;
  d: string;
  labelX: number;
  labelY: number;
  isSameLane: boolean;
}

interface DisplayLane {
  index: number;
  name: string;
  count: number;
  x: number;
}

const display = computed(() => {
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
  // 直接与 root 相连的节点集合
  const directConnectedKeys = new Set(
    (graph.value?.edges ?? [])
      .filter((e) => e.source === rootKey || e.target === rootKey)
      .flatMap((e) => [e.source, e.target]),
  );

  // 按泳道分桶归纳各卡片组
  const laneCardGroups = new Map<number, { node?: RelationNode; children: RelationNode[]; type: RelationEntityType }[]>();
  for (const lane of activeLanes) {
    laneCardGroups.set(lane, []);
  }

  for (const [type, values] of buckets) {
    const center = values.filter((n) => n.key === rootKey);
    const rest = values.filter((n) => n.key !== rootKey);
    const groups: { node?: RelationNode; children: RelationNode[]; type: RelationEntityType }[] = center.map((node) => ({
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

  // 泳道内排序优化：中心节点最先，直接相连一阶节点次之，普通节点和分组在后
  for (const [lane, items] of laneCardGroups) {
    items.sort((a, b) => {
      const isRootA = a.node?.key === rootKey;
      const isRootB = b.node?.key === rootKey;
      if (isRootA) return -1;
      if (isRootB) return 1;

      const isConnA = a.children.some((c) => directConnectedKeys.has(c.key));
      const isConnB = b.children.some((c) => directConnectedKeys.has(c.key));
      if (isConnA && !isConnB) return -1;
      if (!isConnA && isConnB) return 1;

      // 组卡片排在单卡片后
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

  const owners = new Map(result.flatMap((n) => n.children.map((child) => [child.key, n] as const)));
  const validEdges = (graph.value?.edges ?? []).flatMap((edge) => {
    const source = owners.get(edge.source);
    const target = owners.get(edge.target);
    return source && target && source !== target ? [{ ...edge, from: source, to: target }] : [];
  });

  // 跨泳道端口统计，用于无交叉多端点发散
  const outRightMap = new Map<string, typeof validEdges>();
  const outLeftMap = new Map<string, typeof validEdges>();
  const inLeftMap = new Map<string, typeof validEdges>();
  const inRightMap = new Map<string, typeof validEdges>();

  for (const edge of validEdges) {
    if (edge.from.x < edge.to.x) {
      if (!outRightMap.has(edge.from.key)) outRightMap.set(edge.from.key, []);
      outRightMap.get(edge.from.key)!.push(edge);

      if (!inLeftMap.has(edge.to.key)) inLeftMap.set(edge.to.key, []);
      inLeftMap.get(edge.to.key)!.push(edge);
    } else if (edge.from.x > edge.to.x) {
      if (!outLeftMap.has(edge.from.key)) outLeftMap.set(edge.from.key, []);
      outLeftMap.get(edge.from.key)!.push(edge);

      if (!inRightMap.has(edge.to.key)) inRightMap.set(edge.to.key, []);
      inRightMap.get(edge.to.key)!.push(edge);
    }
  }

  // 端口排序：对端 y 坐标越小的排在上方，彻底消除出入端口交叉
  for (const list of outRightMap.values()) list.sort((a, b) => a.to.y - b.to.y);
  for (const list of inLeftMap.values()) list.sort((a, b) => a.from.y - b.from.y);
  for (const list of outLeftMap.values()) list.sort((a, b) => a.to.y - b.to.y);
  for (const list of inRightMap.values()) list.sort((a, b) => a.from.y - b.from.y);

  // 计算每条边的正交圆角折线路径与文字位置
  const displayEdges: DisplayEdge[] = validEdges.map((edge, edgeIndex) => {
    const isSameLane = edge.from.x === edge.to.x;
    let d = '';
    let labelX = 0;
    let labelY = 0;

    if (isSameLane) {
      // 同泳道内垂直直连：上方卡片底部 -> 下方卡片顶部
      const fromAbove = edge.from.y < edge.to.y;
      const x1 = edge.from.x + CARD_WIDTH / 2;
      const y1 = fromAbove ? edge.from.y + CARD_HEIGHT : edge.from.y;
      const x2 = edge.to.x + CARD_WIDTH / 2;
      const y2 = fromAbove ? edge.to.y : edge.to.y + CARD_HEIGHT;
      d = `M ${x1} ${y1} L ${x2} ${y2}`;
      labelX = x1 + 10;
      labelY = (y1 + y2) / 2 + 4;
    } else {
      // 跨泳道连接：自适应多端口 + 正交圆角折线
      const isL2R = edge.from.x < edge.to.x;
      let x1 = 0;
      let y1 = 0;
      let x2 = 0;
      let y2 = 0;

      if (isL2R) {
        const outList = outRightMap.get(edge.from.key)!;
        const fromIdx = outList.indexOf(edge);
        x1 = edge.from.x + CARD_WIDTH;
        y1 = edge.from.y + (CARD_HEIGHT * (fromIdx + 1)) / (outList.length + 1);

        const inList = inLeftMap.get(edge.to.key)!;
        const toIdx = inList.indexOf(edge);
        x2 = edge.to.x;
        y2 = edge.to.y + (CARD_HEIGHT * (toIdx + 1)) / (inList.length + 1);
      } else {
        const outList = outLeftMap.get(edge.from.key)!;
        const fromIdx = outList.indexOf(edge);
        x1 = edge.from.x;
        y1 = edge.from.y + (CARD_HEIGHT * (fromIdx + 1)) / (outList.length + 1);

        const inList = inRightMap.get(edge.to.key)!;
        const toIdx = inList.indexOf(edge);
        x2 = edge.to.x + CARD_WIDTH;
        y2 = edge.to.y + (CARD_HEIGHT * (toIdx + 1)) / (inList.length + 1);
      }

      const dx = x2 - x1;
      const dy = y2 - y1;
      // 在宽裕的泳道通道内分配多轨并排竖线，避免重叠
      const laneGapMid = x1 + dx / 2;
      const trackOffset = ((edgeIndex % 3) - 1) * 14;
      const xMid = isL2R
        ? Math.max(x1 + 16, Math.min(x2 - 16, laneGapMid + trackOffset))
        : Math.min(x1 - 16, Math.max(x2 + 16, laneGapMid + trackOffset));

      if (Math.abs(dy) <= 4) {
        // 几乎水平时直接画水平直线
        d = `M ${x1} ${y1} L ${x2} ${y2}`;
        labelX = (x1 + x2) / 2;
        labelY = y1 - 6;
      } else {
        const s = dy > 0 ? 1 : -1;
        const r = Math.min(10, Math.abs(xMid - x1) - 4, Math.abs(x2 - xMid) - 4, Math.abs(dy) / 2);
        if (isL2R) {
          d = `M ${x1} ${y1} L ${xMid - r} ${y1} Q ${xMid} ${y1} ${xMid} ${y1 + s * r} L ${xMid} ${y2 - s * r} Q ${xMid} ${y2} ${xMid + r} ${y2} L ${x2} ${y2}`;
          labelX = xMid + 8;
          labelY = y2 - 6;
        } else {
          d = `M ${x1} ${y1} L ${xMid + r} ${y1} Q ${xMid} ${y1} ${xMid} ${y1 + s * r} L ${xMid} ${y2 - s * r} Q ${xMid} ${y2} ${xMid - r} ${y2} L ${x2} ${y2}`;
          labelX = xMid - 8;
          labelY = y2 - 6;
        }
      }
    }

    return {
      key: edge.key,
      source: edge.source,
      target: edge.target,
      label: edge.label,
      evidence: edge.evidence,
      history: edge.history,
      from: edge.from,
      to: edge.to,
      d,
      labelX,
      labelY,
      isSameLane,
    };
  });

  const maxPositions = positions.length ? Math.max(...positions) : 0;
  return {
    nodes: result,
    edges: displayEdges,
    lanes: laneMeta,
    width: Math.max(720, activeLanes.length * LANE_STEP + PAD_X * 2),
    height: Math.max(680, (maxPositions + 1) * V_STEP + PAD_Y * 2),
  };
});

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
    fit();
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
function focus(node: RelationNode) {
  if (node.key === graph.value?.root) return;
  centers.value.push(route.hash);
  void router.replace({ hash: `#relations/${node.type}/${node.id}` });
}
function previous() {
  const hash = centers.value.pop();
  if (hash) void router.replace({ hash });
}
function fit() {
  if (surface.value)
    zoom.value = Math.max(0.35, Math.min(1, surface.value.clientWidth / display.value.width));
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
function path(edge: (typeof display.value.edges)[number]) {
  return edge.d;
}
let drag: { x: number; y: number; left: number; top: number } | null = null;
function pointerDown(event: PointerEvent) {
  if ((event.target as HTMLElement).closest('button') || !surface.value) return;
  drag = {
    x: event.clientX,
    y: event.clientY,
    left: surface.value.scrollLeft,
    top: surface.value.scrollTop,
  };
  surface.value.setPointerCapture(event.pointerId);
}
function pointerMove(event: PointerEvent) {
  if (!drag || !surface.value) return;
  surface.value.scrollLeft = drag.left - event.clientX + drag.x;
  surface.value.scrollTop = drag.top - event.clientY + drag.y;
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
onMounted(() => window.addEventListener('resize', fit));
onBeforeUnmount(() => {
  window.removeEventListener('resize', fit);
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
    <template #header>
      <div class="relations-header">
        <div>
          <span class="relations-eyebrow">业务关系</span>
          <h2>
            全局联查 <span v-if="root">{{ root.label }}</span>
          </h2>
        </div>
        <el-button @click="close">返回业务列表</el-button>
      </div>
    </template>
    <div class="relations-shell">
      <div class="relations-toolbar">
        <el-button :disabled="!centers.length || loading" @click="previous">上一中心</el-button>
        <el-switch v-model="history" active-text="包含历史" :disabled="loading" />
        <el-select
          v-model="typeFilter"
          multiple
          collapse-tags
          placeholder="全部对象类型"
          clearable
          style="width: 210px"
          aria-label="筛选对象类型"
        >
          <el-option
            v-for="type in types"
            :key="type"
            :label="RELATION_ENTITY_LABELS[type]"
            :value="type"
          />
        </el-select>
        <span class="relations-toolbar-spacer" />
        <el-radio-group v-model="listMode" aria-label="显示模式"
          ><el-radio-button :value="false">关系图</el-radio-button
          ><el-radio-button :value="true">关系列表</el-radio-button></el-radio-group
        >
        <template v-if="!listMode"
          ><el-button aria-label="缩小" @click="zoom = Math.max(0.25, zoom - 0.15)">−</el-button
          ><span>{{ Math.round(zoom * 100) }}%</span
          ><el-button aria-label="放大" @click="zoom = Math.min(2, zoom + 0.15)">＋</el-button
          ><el-button @click="fit">适应宽度</el-button></template
        >
      </div>
      <div v-if="error" class="relations-error" role="alert">
        {{ error }} <el-button link type="primary" @click="load">重新加载</el-button>
      </div>
      <div v-if="loading && !graph" class="relations-loading" role="status">正在追溯业务关系…</div>
      <template v-if="graph">
        <div class="relations-summary">
          <span class="relations-live-dot" />以当前对象展开主要业务链 · 已加载
          {{ graph.nodes.length }} 个对象 / {{ graph.edges.length }} 条关系
          <span v-if="loading">· 正在加载更多…</span
          ><span v-if="graph.more.length">· 收拢节点或更多记录可继续展开</span>
        </div>
        <div class="relations-content">
          <div
            v-if="!listMode"
            ref="surface"
            class="relations-surface"
            tabindex="0"
            aria-label="业务关系画布，可滚动查看"
            @pointerdown="pointerDown"
            @pointermove="pointerMove"
            @pointerup="drag = null"
            @pointercancel="drag = null"
          >
            <div
              :style="{ width: `${display.width * zoom}px`, height: `${display.height * zoom}px` }"
            >
              <div
                class="relations-world"
                :style="{
                  width: `${display.width}px`,
                  height: `${display.height}px`,
                  transform: `scale(${zoom})`,
                }"
              >
                <div
                  v-for="lane in display.lanes"
                  :key="lane.name"
                  class="relations-lane"
                  :style="{ left: `${lane.x}px`, width: `${CARD_WIDTH}px` }"
                >
                  <div class="relations-lane-header">
                    <span class="relations-lane-title">{{ lane.name }}</span>
                    <span class="relations-lane-badge">{{ lane.count }}</span>
                  </div>
                </div>
                <svg
                  :width="display.width"
                  :height="display.height"
                  class="relations-lines"
                  aria-hidden="true"
                >
                  <defs>
                    <marker
                      id="relations-arrow"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="5"
                      markerHeight="5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="#94a3b8" />
                    </marker>
                    <marker
                      id="relations-arrow-active"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="5"
                      markerHeight="5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="#2563eb" />
                    </marker>
                  </defs>
                  <g
                    v-for="edge in display.edges"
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
                    <!-- 隐形加粗响应区域 -->
                    <path :d="edge.d" class="edge-hitbox" />
                    <path
                      :d="edge.d"
                      class="edge-line"
                      :marker-end="
                        edge.key === hoveredEdgeKey || edge.source === selectedKey || edge.target === selectedKey
                          ? 'url(#relations-arrow-active)'
                          : 'url(#relations-arrow)'
                      "
                    />
                    <title>{{ edge.label }} · {{ evidenceLabel(edge.evidence) }}</title>
                    <!-- 纯净清晰文字：不要胶囊底色，使用高对比度白色描边 -->
                    <text
                      v-if="
                        edge.key === hoveredEdgeKey ||
                        ((edge.source === selectedKey || edge.target === selectedKey) && selectedEdges.length <= 4)
                      "
                      :x="edge.labelX"
                      :y="edge.labelY"
                      class="edge-text"
                    >
                      {{ edge.label }}
                    </text>
                  </g>
                </svg>
                <button
                  v-for="item in display.nodes"
                  :key="item.key"
                  class="relation-card"
                  :class="{
                    'is-root': item.node?.key === graph.root,
                    'is-selected': item.node?.key === selectedKey,
                    'is-history': item.node?.history,
                    'is-group': !item.node,
                  }"
                  :style="{ left: `${item.x}px`, top: `${item.y}px`, width: `${CARD_WIDTH}px`, height: `${CARD_HEIGHT}px` }"
                  @click="inspect(item)"
                >
                  <div class="relation-card-top">
                    <span class="relation-card-type">{{ RELATION_ENTITY_LABELS[item.type] }}</span>
                    <span v-if="item.node?.key === graph.root" class="relation-card-badge-root">当前中心</span>
                    <span v-else-if="item.node" class="relation-card-badge">{{ status(item.node) }}</span>
                  </div>
                  <strong class="relation-card-title" :title="item.label">{{ item.label }}</strong>
                  <div class="relation-card-footer">
                    <span v-if="!item.node" class="relation-card-group-hint">点击展开这一组</span>
                    <span v-else class="relation-card-id">#{{ item.node.id }}</span>
                  </div>
                </button>
              </div>
            </div>
          </div>
          <div v-else class="relations-list">
            <el-table
              max-height="520"
              :data="
                graph.nodes.filter(
                  (n) => !typeFilter.length || typeFilter.includes(n.type) || n.key === graph?.root,
                )
              "
              @row-click="(node: RelationNode) => (selectedKey = node.key)"
            >
              <el-table-column label="对象类型" width="110"
                ><template #default="{ row }">{{
                  RELATION_ENTITY_LABELS[row.type as RelationEntityType]
                }}</template></el-table-column
              >
              <el-table-column
                prop="label"
                label="业务对象"
                min-width="240"
                show-overflow-tooltip
              />
              <el-table-column label="状态" width="100"
                ><template #default="{ row }">{{ status(row) }}</template></el-table-column
              >
              <el-table-column label="操作" width="165"
                ><template #default="{ row }"
                  ><el-button link type="primary" @click.stop="selectedKey = row.key"
                    >关系详情</el-button
                  ><el-button link type="primary" @click.stop="focus(row)"
                    >设为中心</el-button
                  ></template
                ></el-table-column
              >
            </el-table>
          </div>
          <aside class="relations-detail" aria-label="所选对象关系详情">
            <template v-if="selected">
              <span class="relations-eyebrow">{{ RELATION_ENTITY_LABELS[selected.type] }}</span>
              <h3>{{ selected.label }}</h3>
              <el-tag size="small" :type="selected.history ? 'info' : 'primary'">{{
                status(selected)
              }}</el-tag>
              <div class="relations-detail-actions">
                <el-button v-if="selected.key !== graph.root" @click="focus(selected)"
                  >设为中心</el-button
                ><el-button v-if="selected.href" @click="original(selected)">查看原记录</el-button>
              </div>
              <el-button
                v-if="more.has(selected.key)"
                type="primary"
                plain
                :loading="loading"
                @click="expand(selected)"
                >{{ more.get(selected.key)! > 1 ? '加载更多关联' : '继续展开关联' }}</el-button
              >
              <h4>
                已加载的直接关系 <span>{{ selectedEdges.length }}</span>
              </h4>
              <button
                v-for="edge in selectedEdges"
                :key="edge.key"
                class="relation-detail-edge"
                :class="{ 'is-active': edge.key === hoveredEdgeKey }"
                @mouseenter="hoveredEdgeKey = edge.key"
                @mouseleave="hoveredEdgeKey = ''"
                @click="selectedKey = edge.source === selectedKey ? edge.target : edge.source"
              >
                <span>{{ edge.label }} <small v-if="edge.history">历史</small></span
                ><strong>{{
                  nodesByKey.get(edge.source === selectedKey ? edge.target : edge.source)?.label
                }}</strong
                ><small
                  >{{ RELATION_ENTITY_LABELS[nodesByKey.get(edge.source)!.type] }} →
                  {{ RELATION_ENTITY_LABELS[nodesByKey.get(edge.target)!.type] }} · 来源：{{
                    evidenceLabel(edge.evidence)
                  }}</small
                >
              </button>
              <p v-if="!selectedEdges.length" class="relations-note">
                当前范围内未找到可见关联。{{
                  !history ? '可开启“包含历史”查看历史记录和关系。' : ''
                }}
              </p>
              <div
                v-if="
                  selected.type === 'product' &&
                  auth.canView('contract') &&
                  auth.canViewContractField('canViewAmount')
                "
                class="relations-note"
              >
                <el-button
                  link
                  type="primary"
                  @click="router.push(`/system/pricing-analysis?productId=${selected.id}`)"
                  >查看相关价格分析</el-button
                >
              </div>
            </template>
          </aside>
        </div>
      </template>
      <div v-else-if="!loading && !error" class="relations-loading">
        请从业务列表选择要联查的记录。
      </div>
      <p class="relations-footnote">
        仅展示当前账号有权查看的真实关系。已完成业务正常显示；历史信息按开关查看。分组数量为本次已加载数量。
      </p>
    </div>
  </el-dialog>
</template>

<style>
.relations-dialog {
  padding: 0 !important;
  background: #f4f6f9 !important;
}
.relations-dialog .el-dialog__header {
  margin: 0;
  padding: 18px 24px;
  border-bottom: 1px solid #dde3ec;
  background: #fff;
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
.relations-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
}
.relations-eyebrow {
  font-size: 11px;
  color: #667085;
  letter-spacing: 0.08em;
}
h2 {
  margin: 4px 0 0;
  font-size: 20px;
  color: #172033;
}
h2 span {
  margin-left: 14px;
  font-size: 14px;
  font-weight: 400;
  color: #4c5870;
}
.relations-shell {
  display: flex;
  flex-direction: column;
  min-height: calc(100vh - 100px);
}
.relations-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 24px;
  background: #fff;
  border-bottom: 1px solid #dde3ec;
  flex-wrap: wrap;
}
.relations-toolbar-spacer {
  flex: 1;
}
.relations-toolbar .el-button + .el-button {
  margin-left: 0;
}
.relations-summary {
  padding: 12px 24px;
  font-size: 12px;
  color: #4c5870;
}
.relations-live-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-right: 7px;
  border-radius: 50%;
  background: #1769e0;
}
.relations-content {
  display: flex;
  flex: 1;
  min-height: 600px;
  margin: 0 20px;
  gap: 16px;
}
.relations-surface {
  flex: 1;
  min-width: 0;
  height: calc(100vh - 250px);
  min-height: 520px;
  overflow: auto;
  border: 1px solid #dde3ec;
  border-radius: 8px;
  background-color: #f8fafc;
  background-image: radial-gradient(#cfd8e5 0.8px, transparent 0.8px);
  background-size: 18px 18px;
  cursor: grab;
}
.relations-surface:active {
  cursor: grabbing;
}
.relations-world {
  position: relative;
  transform-origin: 0 0;
}
.relations-lane {
  position: absolute;
  top: 16px;
  box-sizing: border-box;
}
.relations-lane-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 10px;
  border-bottom: 1px solid #e2e8f0;
}
.relations-lane-title {
  font-size: 13px;
  font-weight: 600;
  color: #475569;
  letter-spacing: 0.02em;
}
.relations-lane-badge {
  font-size: 11px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 10px;
  background: #e2e8f0;
  color: #64748b;
}
.relations-lines {
  position: absolute;
  inset: 0;
  overflow: visible;
  pointer-events: auto;
}
.relation-edge-group {
  cursor: pointer;
}
.relation-edge-group .edge-hitbox {
  fill: none;
  stroke: transparent;
  stroke-width: 14;
}
.relation-edge-group .edge-line {
  fill: none;
  stroke: #94a3b8;
  stroke-width: 1.5;
  transition: stroke 0.15s ease, stroke-width 0.15s ease;
}
.relation-edge-group.is-related .edge-line {
  stroke: #2563eb;
  stroke-width: 2;
}
.relation-edge-group.is-hovered .edge-line {
  stroke: #1d4ed8;
  stroke-width: 2.5;
}
.relation-edge-group.is-history .edge-line {
  stroke-dasharray: 5 4;
}
.relation-edge-group .edge-text {
  font-size: 11px;
  font-weight: 500;
  fill: #1e3a8a;
  paint-order: stroke fill;
  stroke: #f8fafc;
  stroke-width: 3.5px;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
  user-select: none;
}
.relation-card {
  position: absolute;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 10px 12px;
  border: 1px solid #e2e8f0;
  border-left: 3px solid #cbd5e1;
  border-radius: 8px;
  background: #ffffff;
  color: #0f172a;
  cursor: pointer;
  font-family: inherit;
  text-align: left;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04), 0 1px 2px rgba(15, 23, 42, 0.02);
  transition: transform 0.12s ease, box-shadow 0.12s ease, border-color 0.12s ease;
}
.relation-card:hover {
  border-color: #93c5fd;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08);
  transform: translateY(-1px);
}
.relation-card.is-selected {
  border-color: #2563eb;
  border-left-color: #2563eb;
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.2), 0 4px 12px rgba(15, 23, 42, 0.08);
}
.relation-card.is-root {
  background: linear-gradient(180deg, #f0f7ff 0%, #ffffff 100%);
  border-color: #3b82f6;
  border-left: 4px solid #2563eb;
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.25), 0 6px 16px rgba(37, 99, 235, 0.12);
}
.relation-card.is-group {
  background: #f8fafc;
  border-style: dashed;
  border-left-style: solid;
}
.relation-card.is-history {
  opacity: 0.85;
  border-style: dashed;
}
.relation-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.relation-card-type {
  font-size: 11px;
  font-weight: 500;
  color: #64748b;
}
.relation-card-badge {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  background: #f1f5f9;
  color: #475569;
  max-width: 90px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.relation-card-badge-root {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 4px;
  background: #dbeafe;
  color: #1d4ed8;
  font-weight: 500;
}
.relation-card-title {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  color: #0f172a;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  width: 100%;
}
.relation-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10px;
  color: #94a3b8;
}
.relation-card-group-hint {
  color: #2563eb;
  font-weight: 500;
}
.relation-card-id {
  color: #94a3b8;
  font-family: inherit;
}
.relations-detail {
  flex: 0 0 300px;
  background: #fff;
  border: 1px solid #dde3ec;
  border-radius: 8px;
  padding: 18px;
  max-height: calc(100vh - 250px);
  overflow: auto;
}
.relations-detail h3 {
  margin: 8px 0 12px;
  font-size: 17px;
  line-height: 1.5;
  word-break: break-word;
}
.relations-detail h4 {
  font-size: 13px;
  margin: 24px 0 12px;
}
.relations-detail h4 span {
  color: #667085;
  font-weight: 400;
}
.relations-detail-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin: 16px 0;
}
.relations-detail-actions .el-button {
  margin-left: 0;
}
.relation-detail-edge {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 5px;
  text-align: left;
  border: 0;
  border-top: 1px solid #edf0f5;
  background: #fff;
  padding: 10px 8px;
  border-radius: 6px;
  cursor: pointer;
  font-family: inherit;
  transition: background-color 0.12s ease;
}
.relation-detail-edge:hover,
.relation-detail-edge.is-active {
  background-color: #f0f7ff;
}
.relation-detail-edge span {
  color: #1769e0;
  font-size: 12px;
  font-weight: 500;
}
.relation-detail-edge strong {
  font-size: 12px;
  color: #172033;
  font-weight: 500;
}
.relation-detail-edge small {
  color: #667085;
  font-size: 10px;
  overflow-wrap: anywhere;
}
.relations-note,
.relations-footnote {
  color: #667085;
  font-size: 12px;
  line-height: 1.7;
}
.relations-footnote {
  padding: 10px 24px;
  margin: 0;
}
.relations-loading {
  display: grid;
  place-items: center;
  min-height: 400px;
  color: #667085;
}
.relations-error {
  padding: 14px 24px;
  color: #c14531;
  background: #fff3ee;
}
.relations-list {
  flex: 1;
  min-width: 0;
  background: #fff;
  border-radius: 8px;
}
@media (max-width: 900px) {
  .relations-content {
    flex-direction: column;
    margin: 0 10px;
  }
  .relations-detail {
    flex: auto;
    max-height: 400px;
  }
  .relations-surface {
    min-height: 380px;
    height: 55vh;
  }
  .relations-header {
    align-items: flex-start;
  }
  .relations-header h2 span {
    display: block;
    margin: 5px 0 0;
  }
  .relations-toolbar {
    padding: 10px;
    gap: 8px;
  }
  .relations-content {
    min-height: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  * {
    scroll-behavior: auto;
  }
}
</style>
